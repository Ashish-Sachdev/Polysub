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

export function check(condition, label) {
  if (condition) console.log(`PASS ${label}`);
  else throw new Error(`FAIL ${label}`);
}

export async function startFixtureServer() {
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
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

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

export async function launchExtension() {
  const firstContext = await launch([]);
  const firstWorker = await serviceWorker(firstContext);
  const extensionId = new URL(firstWorker.url()).host;
  await firstContext.close();

  const context = await launch([`--allowlisted-extension-id=${extensionId}`]);
  const worker = await serviceWorker(context);
  return { context, worker };
}

export async function startOnPage(worker, url, settings) {
  return worker.evaluate(async ({ target, settings }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === target) ?? tabs.find((t) => t.active && t.status === 'complete');
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    return self.lingualens.startCapture({ tabId: tab.id, streamId, settings });
  }, { target: url, settings });
}

export async function offscreenCount(worker) {
  return worker.evaluate(async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return contexts.length;
  });
}
