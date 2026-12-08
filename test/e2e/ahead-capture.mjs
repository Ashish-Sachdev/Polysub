import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { check, launchExtension } from './harness.mjs';

const fixturesDir = fileURLToPath(new URL('../fixtures/', import.meta.url));
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.m4s': 'video/mp4',
  '.mp4': 'video/mp4'
};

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

async function waitForChunks(worker, count, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await worker.evaluate(() => self.__chunks?.length ?? 0)) >= count) return;
    await sleep(100);
  }
}

async function main() {
  const server = await startServer();
  const port = server.port;
  const topUrl = `http://127.0.0.1:${port}/hls-page/top.html?player=${encodeURIComponent(`http://localhost:${port}/hls-page/player.html`)}`;
  const { context, worker } = await launchExtension();
  try {
    await worker.evaluate(() => {
      self.__chunks = [];
      chrome.runtime.onMessage.addListener((m) => {
        if (m?.target !== 'background' || m.type !== 'ahead-audio') return false;
        self.__chunks.push({
          mediaStart: m.mediaStart,
          duration: m.duration,
          playbackTime: m.playbackTime,
          frameUrl: m.frameUrl,
          at: Date.now()
        });
        return false;
      });
    });

    const page = await context.newPage();
    await page.goto(topUrl);

    const frameDeadline = Date.now() + 15000;
    let frame = null;
    while (!frame && Date.now() < frameDeadline) {
      frame = page.frames().find((f) => f !== page.mainFrame() && f.url().includes('player.html'));
      if (!frame) await sleep(100);
    }
    check(frame !== null, 'player iframe loaded');

    await frame.waitForFunction(
      () => {
        const v = document.getElementById('v');
        return Boolean(v && v.buffered.length && v.buffered.end(0) >= 10);
      },
      null,
      { timeout: 20000 }
    );

    await frame.evaluate(() => document.getElementById('v').play());
    await sleep(1500);

    await worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => t.url?.includes('top.html')) ?? tabs.find((t) => t.active && t.status === 'complete');
      await self.lingualens.armAhead(tab.id);
    });

    await waitForChunks(worker, 5, 15000);
    const chunks = await worker.evaluate(() => self.__chunks);
    check(chunks.length >= 5, `captured ${chunks.length} audio fragments`);
    check(chunks.every((c) => c.frameUrl.includes('player.html')), 'fragments come from the player iframe');
    const starts = chunks.map((c) => c.mediaStart);
    check(starts.every((s, i) => i === 0 || s > starts[i - 1]), 'fragment times increase');
    check(Math.abs(starts[1] - 4) < 0.1, `second fragment starts at ~4 s (${starts[1]})`);
    const total = chunks.reduce((s, c) => s + c.duration, 0);
    check(total >= 20, `decoded ${total.toFixed(1)} s of audio`);
    const lead = Math.max(...chunks.map((c) => c.mediaStart - (c.playbackTime ?? 0)));
    check(lead >= 10, `audio captured ${lead.toFixed(1)} s ahead of playback`);

    check((await page.evaluate(() => document.getElementById('lingualens-root'))) === null, 'top frame drew no live overlay');
    check((await frame.evaluate(() => document.getElementById('lingualens-root'))) === null, 'player iframe drew no live overlay');

    console.log('AHEAD CAPTURE E2E OK');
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
