import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { check, launchExtension, startOnPage } from './harness.mjs';
import { wordErrorRate } from '../../bench/wer.mjs';

const fixturesDir = fileURLToPath(new URL('../fixtures/', import.meta.url));
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.m4s': 'video/mp4',
  '.mp4': 'video/mp4'
};

const REFERENCE = [
  'HE TELLS US THAT AT THIS FESTIVE SEASON OF THE YEAR WITH CHRISTMAS AND ROAST BEEF LOOMING BEFORE US SIMILES DRAWN FROM EATING AND ITS RESULTS OCCUR MOST READILY TO THE MIND',
  "HE HAS GRAVE DOUBTS WHETHER SIR FREDERICK LEIGHTON'S WORK IS REALLY GREEK AFTER ALL AND CAN DISCOVER IN IT BUT LITTLE OF ROCKY ITHACA"
].join(' ');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startServer() {
  const server = createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    try {
      const body = await readFile(path.join(fixturesDir, name));
      res.writeHead(200, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function playerFrame(page) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const frame = page.frames().find((f) => f !== page.mainFrame() && f.url().includes('player.html'));
    if (frame) return frame;
    await sleep(100);
  }
  return null;
}

async function main() {
  const server = await startServer();
  const port = server.port;
  const topUrl = `http://127.0.0.1:${port}/hls-page/top.html?player=${encodeURIComponent(`http://localhost:${port}/hls-page/player.html`)}`;
  const { context, worker } = await launchExtension();
  try {
    await worker.evaluate(() => {
      self.__captions = [];
      self.__translations = [];
      self.__stats = [];
      self.__statuses = [];
      chrome.runtime.onMessage.addListener((m) => {
        if (m?.target !== 'background') return false;
        const at = Date.now();
        if (m.type === 'caption' && m.ahead) self.__captions.push({ ...m, at });
        if (m.type === 'caption-translation') self.__translations.push({ ...m, at });
        if (m.type === 'stats') self.__stats.push({ ...m, at });
        if (m.type === 'status') self.__statuses.push({ ...m, at });
        return false;
      });
    });

    const page = await context.newPage();
    await page.goto(topUrl);
    const frame = await playerFrame(page);
    check(frame !== null, 'player iframe loaded');

    await frame.waitForFunction(
      () => {
        const v = document.getElementById('v');
        return Boolean(v && v.buffered.length && v.buffered.end(0) >= 10);
      },
      null,
      { timeout: 20000 }
    );

    const settings = { audioLanguage: 'auto', modelSize: 'auto', showTranslation: true };
    const started = await startOnPage(worker, topUrl, settings);
    check(started.ok === true, 'start capture');

    const modeDeadline = Date.now() + 20000;
    let mode = null;
    while (Date.now() < modeDeadline) {
      mode = await worker.evaluate(() => self.polysub.getMode());
      if (mode === 'ahead') break;
      await sleep(100);
    }
    check(mode === 'ahead', 'switched to ahead mode');

    const languageDeadline = Date.now() + 240000;
    let detected = null;
    while (Date.now() < languageDeadline) {
      const statuses = await worker.evaluate(() => self.__statuses);
      const error = statuses.find((s) => s.state === 'error');
      if (error) throw new Error(error.message);
      detected = statuses.find((s) => s.state === 'language-detected' && s.language === 'en');
      if (detected) break;
      await sleep(250);
    }
    check(Boolean(detected), 'detected English');

    const captions = [];
    let translations = [];
    let seen = 0;
    const time = () => frame.evaluate(() => document.getElementById('v').currentTime);
    const collect = async () => {
      const snapshot = await worker.evaluate(() => ({ captions: self.__captions, translations: self.__translations }));
      const at = await time();
      while (seen < snapshot.captions.length) {
        captions.push({ ...snapshot.captions[seen], observedTime: at });
        seen += 1;
      }
      translations = snapshot.translations;
      return snapshot;
    };

    // Let Whisper run ahead while the movie is still paused: that is the point of ahead mode.
    const preRollDeadline = Date.now() + 120000;
    while (Date.now() < preRollDeadline && captions.length < 3) {
      await collect();
      await sleep(250);
    }

    await frame.evaluate(() => document.getElementById('v').play());

    const playDeadline = Date.now() + 60000;
    let ended = false;
    while (Date.now() < playDeadline) {
      await collect();
      ended = await frame.evaluate(() => document.getElementById('v').ended);
      if (ended) break;
      await sleep(250);
    }

    // Let the last windows and their translations settle.
    const settleDeadline = Date.now() + 60000;
    let stableSince = Date.now();
    let lastCount = captions.length;
    while (Date.now() < settleDeadline) {
      await collect();
      if (captions.length !== lastCount) {
        lastCount = captions.length;
        stableSince = Date.now();
      }
      if (Date.now() - stableSince >= 5000 && translations.length >= 1) break;
      await sleep(250);
    }

    const stats = await worker.evaluate(() => self.__stats);
    console.log(`statuses: ${JSON.stringify((await worker.evaluate(() => self.__statuses)).map((s) => s.state))}`);
    console.log(`stats: ${JSON.stringify(stats.slice(-3))}`);

    check(captions.length >= 3, `${captions.length} ahead captions`);
    check(captions.some((c) => c.mediaStart - c.observedTime >= 2), 'captions arrive before playback reaches them (≥ 2 s ahead)');
    const sorted = [...captions].sort((a, b) => a.mediaStart - b.mediaStart);
    check(sorted.every((c) => c.mediaEnd > c.mediaStart), 'caption times are ordered');
    const text = sorted.map((c) => c.text).join(' ');
    const wer = wordErrorRate(REFERENCE, text);
    console.log(`WER ${wer.toFixed(2)}: "${text}"`);
    check(wer <= 0.35, `WER ${wer.toFixed(2)} <= 0.35`);
    check(translations.length >= 1, 'translations arrive');
    check((await page.evaluate(() => document.getElementById('polysub-root'))) === null, 'top frame shows no live overlay');

    // Ahead captions are all known by now; they must match the video time when replayed.
    await collect();
    const syncCaptions = [...captions].sort((a, b) => a.mediaStart - b.mediaStart);
    const normalize = (value) => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    const expectedAt = (t) => {
      let found = null;
      for (const caption of syncCaptions) {
        if (caption.mediaStart > t + 0.05) break;
        if (t < caption.mediaEnd + 0.6) found = caption;
      }
      return found;
    };

    await frame.evaluate(() => {
      const v = document.getElementById('v');
      v.currentTime = 0;
      return v.play();
    });

    const readSample = () =>
      frame.evaluate(() => {
        const root = document.getElementById('polysub-root');
        const original = root?.shadowRoot?.querySelector('.ll-caption .ll-original');
        return {
          t: document.getElementById('v').currentTime,
          shown: original?.textContent?.trim() ?? '',
          captions: root?.shadowRoot?.querySelectorAll('.ll-caption').length ?? 0
        };
      });

    const samples = [];
    const syncDeadline = Date.now() + 30000;
    while (Date.now() < syncDeadline) {
      samples.push(await readSample());
      if (await frame.evaluate(() => document.getElementById('v').ended)) break;
      await sleep(300);
    }

    let matches = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const shown = normalize(samples[i].shown);
      const candidates = [samples[i - 1], samples[i], samples[i + 1]].filter(Boolean).map((s) => expectedAt(s.t));
      if (candidates.some((c) => (c ? normalize(c.text) === shown : shown === ''))) matches += 1;
    }
    check(
      matches / samples.length >= 0.9,
      `displayed caption matches video time in ${Math.round((100 * matches) / samples.length)}% of ${samples.length} samples`
    );
    check(samples.reduce((max, s) => Math.max(max, s.captions), 0) <= 1, 'one caption block at a time');

    const midCaption = syncCaptions[1];
    await frame.evaluate((t) => {
      const v = document.getElementById('v');
      v.currentTime = t;
      return v.play();
    }, midCaption.mediaStart + 0.3);
    await sleep(500);
    await frame.evaluate(() => document.getElementById('v').pause());
    await sleep(300);
    const pausedFirst = await readSample();
    await sleep(2000);
    const pausedSecond = await readSample();
    check(!(await frame.evaluate(() => document.getElementById('v').ended)), 'paused mid-playback, not after the end');
    check(pausedFirst.shown !== '', 'a caption is showing at the pause');
    check(pausedSecond.t === pausedFirst.t, 'video time holds while paused');
    check(normalize(pausedFirst.shown) === normalize(pausedSecond.shown), 'caption holds while paused');
    await frame.evaluate(() => document.getElementById('v').play());

    const seekTarget = syncCaptions[2];
    await frame.evaluate((t) => {
      document.getElementById('v').currentTime = t;
    }, seekTarget.mediaStart + 0.2);
    await sleep(400);
    const seeked = await readSample();
    check(normalize(seeked.shown) === normalize(seekTarget.text), 'seeking shows the caption at the new time');

    console.log('AHEAD E2E OK');
  } finally {
    await context.close();
    await server.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  }
);
