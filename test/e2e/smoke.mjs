import { check, startFixtureServer, launchExtension, startOnPage, offscreenCount } from './harness.mjs';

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
  const server = await startFixtureServer();
  const pageUrl = `${server.baseUrl}/tone.html`;
  try {
    const { context, worker } = await launchExtension();
    try {
      const page = await context.newPage();
      await page.goto(pageUrl);
      await page.evaluate(() => document.querySelector('audio').play());

      const first = await startOnPage(worker, pageUrl, { audioLanguage: 'fr', modelSize: 'tiny', debug: true, showTranslation: false });
      check(first.ok === true, 'start capture');
      check((await offscreenCount(worker)) === 1, 'offscreen document created');

      await waitForLevel(page);
      console.log('PASS overlay shows RMS > 0.01 while tone plays');

      const again = await startOnPage(worker, pageUrl, { audioLanguage: 'fr', modelSize: 'tiny', debug: true, showTranslation: false }).catch((error) => ({ ok: false, error: String(error.message) }));
      check(again.ok === false, 'second start on same tab is refused');

      await worker.evaluate(() => self.lingualens.stopCapture());
      await page.waitForFunction(() => !document.getElementById('lingualens-root'), null, { timeout: 5000 });
      console.log('PASS overlay removed on stop');
      check((await offscreenCount(worker)) === 0, 'offscreen document closed on stop');

      const restart = await startOnPage(worker, pageUrl, { audioLanguage: 'fr', modelSize: 'tiny', debug: true, showTranslation: false });
      check(restart.ok === true, 'restart after stop');
      await waitForLevel(page);
      console.log('PASS levels flow after restart');

      await page.evaluate(() => history.pushState({}, '', location.pathname + '?v=next'));
      await new Promise((resolve) => setTimeout(resolve, 1500));
      check((await worker.evaluate(async () => self.lingualens.getState())) !== null, 'capture survives in-page (pushState) navigation');
      await waitForLevel(page);
      console.log('PASS levels still flow after pushState');

      await page.close();
      let state = await worker.evaluate(async () => self.lingualens.getState());
      const deadline = Date.now() + 5000;
      while (state !== null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        state = await worker.evaluate(async () => self.lingualens.getState());
      }
      check(state === null, 'capture state cleared when tab closes');
      check((await offscreenCount(worker)) === 0, 'offscreen document closed when tab closes');

      const page2 = await context.newPage();
      await page2.goto(pageUrl);
      await page2.evaluate(() => document.querySelector('audio').play());
      const settings = { audioLanguage: 'fr', modelSize: 'tiny', debug: true, showTranslation: false };
      const third = await startOnPage(worker, pageUrl, settings);
      check(third.ok === true, 'start on a new tab');

      await page2.goto(pageUrl.replace('tone.html', 'speech.html'));
      state = await worker.evaluate(async () => self.lingualens.getState());
      const navDeadline = Date.now() + 5000;
      while (state !== null && Date.now() < navDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        state = await worker.evaluate(async () => self.lingualens.getState());
      }
      check(state === null, 'capture stops on a real navigation');

      console.log('E2E OK');
    } finally {
      await context.close();
    }
  } finally {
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
