import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = fileURLToPath(new URL('../../', import.meta.url));
const extensionDir = path.join(root, 'extension');
const fixturesDir = path.join(root, 'test', 'fixtures');

function check(condition, label) {
  if (condition) console.log(`PASS ${label}`);
  else throw new Error(`FAIL ${label}`);
}

const server = createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname) || 'tone.html';
  try {
    const body = await readFile(path.join(fixturesDir, name));
    const type = name.endsWith('.html')
      ? 'text/html'
      : name.endsWith('.wav')
        ? 'audio/wav'
        : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const pageUrl = `http://127.0.0.1:${port}/tone.html`;

async function launch(extraArgs) {
  return chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    ignoreDefaultArgs: ['--mute-audio'],
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      '--autoplay-policy=no-user-gesture-required',
      ...extraArgs
    ]
  });
}

async function serviceWorker(context) {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  return worker;
}

async function startOnPage(worker, url) {
  return worker.evaluate(async (target) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === target) ?? tabs.find((t) => t.active && t.status === 'complete');
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    return self.lingualens.startCapture({ tabId: tab.id, streamId, settings: { audioLanguage: 'fr' } });
  }, url);
}

async function offscreenCount(worker) {
  return worker.evaluate(async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return contexts.length;
  });
}

async function waitForLevel(page) {
  await page.waitForFunction(
    () => {
      const text =
        document.getElementById('lingualens-root')?.shadowRoot?.querySelector('.level')?.textContent ?? '';
      return parseFloat(text.replace('RMS ', '')) > 0.01;
    },
    null,
    { timeout: 15000 }
  );
}

async function main() {
  try {
    const firstContext = await launch([]);
    const firstWorker = await serviceWorker(firstContext);
    const extensionId = new URL(firstWorker.url()).host;
    await firstContext.close();

    const context = await launch([`--allowlisted-extension-id=${extensionId}`]);
    try {
      const worker = await serviceWorker(context);

      const page = await context.newPage();
      await page.goto(pageUrl);
      await page.evaluate(() => document.querySelector('audio').play());

      const first = await startOnPage(worker, pageUrl);
      check(first.ok === true, 'start capture');
      check((await offscreenCount(worker)) === 1, 'offscreen document created');

      await waitForLevel(page);
      console.log('PASS overlay shows RMS > 0.01 while tone plays');

      const again = await startOnPage(worker, pageUrl).catch((error) => ({ ok: false, error: String(error.message) }));
      check(again.ok === false, 'second start on same tab is refused');

      await worker.evaluate(() => self.lingualens.stopCapture());
      await page.waitForFunction(() => !document.getElementById('lingualens-root'), null, { timeout: 5000 });
      console.log('PASS overlay removed on stop');
      check((await offscreenCount(worker)) === 0, 'offscreen document closed on stop');

      const restart = await startOnPage(worker, pageUrl);
      check(restart.ok === true, 'restart after stop');
      await waitForLevel(page);
      console.log('PASS levels flow after restart');

      await page.close();
      let state = await worker.evaluate(async () => self.lingualens.getState());
      const deadline = Date.now() + 5000;
      while (state !== null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        state = await worker.evaluate(async () => self.lingualens.getState());
      }
      check(state === null, 'capture state cleared when tab closes');
      check((await offscreenCount(worker)) === 0, 'offscreen document closed when tab closes');

      console.log('E2E OK');
    } finally {
      await context.close();
    }
  } finally {
    server.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  }
);
