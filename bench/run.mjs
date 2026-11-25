import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { wordErrorCounts } from './wer.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = fileURLToPath(new URL('../', import.meta.url));
const resultsDir = path.join(root, 'bench', 'results');

function parseArgs(argv) {
  const options = { models: 'tiny,base', devices: 'wasm,webgpu', headed: false, channel: 'chromium', browser: '' };
  for (const arg of argv) {
    if (arg === '--headed') options.headed = true;
    else if (arg.startsWith('--models=')) options.models = arg.slice('--models='.length);
    else if (arg.startsWith('--devices=')) options.devices = arg.slice('--devices='.length);
    else if (arg.startsWith('--channel=')) options.channel = arg.slice('--channel='.length);
    else if (arg.startsWith('--browser=')) options.browser = arg.slice('--browser='.length);
  }
  return {
    models: options.models.split(',').filter(Boolean),
    devices: options.devices.split(',').filter(Boolean),
    headed: options.headed,
    channel: options.channel,
    browser: options.browser
  };
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  const header = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const fields = parseCsvLine(line);
    const row = {};
    header.forEach((name, i) => {
      row[name] = fields[i] ?? '';
    });
    return row;
  });
}

function parseCsvLine(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

function toCsv(rows, columns) {
  const escape = (value) => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((column) => escape(row[column])).join(','));
  return `${lines.join('\n')}\n`;
}

const MIME_TYPES = {
  '.html': 'text/html',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.csv': 'text/csv',
  '.json': 'application/json'
};

function startServer() {
  const rootDir = path.resolve(root);
  const server = createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!urlPath.startsWith('/bench/') && !urlPath.startsWith('/extension/')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const filePath = path.normalize(path.join(rootDir, urlPath));
    if (!filePath.startsWith(rootDir + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const body = await readFile(filePath);
      const type = MIME_TYPES[path.extname(filePath)] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': type });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

function clipError(reference, hypothesis) {
  const { errors, referenceWords } = wordErrorCounts(reference, hypothesis);
  if (referenceWords === 0) return { errors, referenceWords, wer: errors === 0 ? 0 : 1 };
  return { errors, referenceWords, wer: errors / referenceWords };
}

function chunkRows(results) {
  return results.cases.flatMap((testCase) =>
    testCase.rows.map((row) => ({
      model: row.model,
      device: row.device,
      clip: row.clip,
      language: row.language,
      chunk: row.chunk,
      audio_ms: row.audio_ms,
      latency_ms: row.latency_ms,
      rtf: row.rtf
    }))
  );
}

function summaryRows(results, clips) {
  const references = new Map(clips.map((clip) => [clip.file, clip.reference]));
  const rows = [];
  for (const testCase of results.cases) {
    for (const language of ['en', 'fr']) {
      const caseRows = testCase.rows.filter((row) => row.language === language);
      if (caseRows.length === 0) continue;
      const latencies = caseRows.map((row) => row.latency_ms).sort((a, b) => a - b);
      const meanLatency = Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length);
      const meanRtf = Number((caseRows.reduce((sum, row) => sum + row.rtf, 0) / caseRows.length).toFixed(3));
      let errors = 0;
      let words = 0;
      let clipCount = 0;
      for (const transcript of testCase.transcripts) {
        if (transcript.language !== language) continue;
        clipCount += 1;
        const counted = clipError(references.get(transcript.clip), transcript.hypothesis);
        errors += counted.errors;
        words += counted.referenceWords;
      }
      rows.push({
        model: testCase.model,
        device: testCase.device,
        language,
        clips: clipCount,
        chunks: caseRows.length,
        load_ms: testCase.loadMs,
        mean_latency_ms: meanLatency,
        p90_latency_ms: percentile(latencies, 0.9),
        mean_rtf: meanRtf,
        wer: Number((words === 0 ? (errors === 0 ? 0 : 1) : errors / words).toFixed(3))
      });
    }
  }
  return rows;
}

function transcriptRows(results, clips) {
  const references = new Map(clips.map((clip) => [clip.file, clip.reference]));
  return results.cases.flatMap((testCase) =>
    testCase.transcripts.map((transcript) => {
      const reference = references.get(transcript.clip);
      const { wer } = clipError(reference, transcript.hypothesis);
      return {
        model: transcript.model,
        device: transcript.device,
        clip: transcript.clip,
        language: transcript.language,
        wer: Number(wer.toFixed(3)),
        hypothesis: transcript.hypothesis,
        reference
      };
    })
  );
}

function summaryMarkdown(summary, skipped, browserName, browserVersion, headed) {
  const lines = [
    '| Model | Device | Language | Mean latency / chunk | p90 latency | RTF | WER |',
    '|---|---|---|---|---|---|---|'
  ];
  for (const row of summary) {
    lines.push(
      `| whisper-${row.model} | ${row.device} | ${row.language.toUpperCase()} | ${row.mean_latency_ms} ms | ${row.p90_latency_ms} ms | ${row.mean_rtf} | ${(row.wer * 100).toFixed(1)}% |`
    );
  }
  lines.push('');
  for (const skip of skipped) lines.push(`_${skip.device} skipped: ${skip.reason}._`);
  lines.push('');
  lines.push(
    `Clips: 5 EN (LibriSpeech) + 5 FR (Multilingual LibriSpeech), 6–14 s each, chunked by the extension's VAD. Browser: ${browserName} ${browserVersion}${headed ? ' (headed)' : ' (headless)'}. Run on ${new Date().toISOString().slice(0, 10)}.`
  );
  return `${lines.join('\n')}\n`;
}

async function main() {
  const { models, devices, headed, channel, browser: browserPath } = parseArgs(process.argv.slice(2));
  if (browserPath && !existsSync(browserPath)) throw new Error(`Browser not found: ${browserPath}`);
  const proxyServer = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
  const clips = parseCsv(await readFile(path.join(root, 'bench', 'clips', 'clips.csv'), 'utf8'));
  const server = await startServer();
  let browser;
  try {
    browser = browserPath
      ? await chromium.launch({
          executablePath: browserPath,
          headless: !headed,
          args: ['--enable-unsafe-webgpu'],
          ...(proxyServer ? { proxy: { server: proxyServer, bypass: '127.0.0.1,localhost' } } : {})
        })
      : await chromium.launch({
          channel,
          headless: !headed,
          args: ['--enable-unsafe-webgpu'],
          ...(proxyServer ? { proxy: { server: proxyServer, bypass: '127.0.0.1,localhost' } } : {})
        });
    const page = await browser.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') console.error(`[page] ${message.text()}`);
      else if (message.type() === 'log') console.log(`[bench] ${message.text()}`);
    });
    await page.goto(`${server.baseUrl}/bench/bench.html`);
    await page.waitForFunction(() => window.benchReady === true, null, { timeout: 60000 });
    page.setDefaultTimeout(3600000);
    const results = await page.evaluate((args) => window.runBench(args), {
      models,
      devices,
      clips: clips.map((clip) => ({ file: clip.file, language: clip.language }))
    });

    const chunks = chunkRows(results);
    const summary = summaryRows(results, clips);
    const transcripts = transcriptRows(results, clips);
    const browserName = browserPath ? path.basename(browserPath) : channel;
    const browserVersion = browser.version();

    await mkdir(resultsDir, { recursive: true });
    const chunkColumns = ['model', 'device', 'clip', 'language', 'chunk', 'audio_ms', 'latency_ms', 'rtf'];
    const summaryColumns = [
      'model',
      'device',
      'language',
      'clips',
      'chunks',
      'load_ms',
      'mean_latency_ms',
      'p90_latency_ms',
      'mean_rtf',
      'wer'
    ];
    const transcriptColumns = ['model', 'device', 'clip', 'language', 'wer', 'hypothesis', 'reference'];
    const markdown = summaryMarkdown(summary, results.skipped, browserName, browserVersion, headed);

    const paths = {
      chunks: path.join(resultsDir, 'chunks.csv'),
      summary: path.join(resultsDir, 'summary.csv'),
      transcripts: path.join(resultsDir, 'transcripts.csv'),
      markdown: path.join(resultsDir, 'summary.md')
    };
    await writeFile(paths.chunks, toCsv(chunks, chunkColumns));
    await writeFile(paths.summary, toCsv(summary, summaryColumns));
    await writeFile(paths.transcripts, toCsv(transcripts, transcriptColumns));
    await writeFile(paths.markdown, markdown);

    console.log(markdown);
    console.log(`Wrote ${Object.values(paths).join('\n      ')}`);
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  }
);
