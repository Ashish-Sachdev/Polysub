import { check, startFixtureServer, launchExtension, startOnPage } from './harness.mjs';
import { wordErrorRate } from '../../bench/wer.mjs';
import { readFile } from 'node:fs/promises';

const CASES = [
  {
    clip: 'speech-fr.wav',
    language: 'fr',
    reference:
      "il se trouva que sur tous essayée a pas un d'eux elle ne convenait plusieurs avaient la tête trop menue aucuns trop grosse aucuns même cornue"
  },
  {
    clip: 'speech-en.wav',
    language: 'en',
    reference:
      "HE HAS GRAVE DOUBTS WHETHER SIR FREDERICK LEIGHTON'S WORK IS REALLY GREEK AFTER ALL AND CAN DISCOVER IN IT BUT LITTLE OF ROCKY ITHACA"
  }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const server = await startFixtureServer();
  const { context, worker } = await launchExtension();
  try {
    await worker.evaluate(() => {
      self.__captions = [];
      self.__statuses = [];
      self.__translations = [];
      self.__stats = [];
      chrome.runtime.onMessage.addListener((m) => {
        if (m?.target !== 'background') return false;
        if (m.type === 'caption') self.__captions.push(m);
        if (m.type === 'status') self.__statuses.push(m);
        if (m.type === 'caption-translation') self.__translations.push(m);
        if (m.type === 'stats') self.__stats.push(m);
        return false;
      });
    });

    const page = await context.newPage();

    for (const testCase of CASES) {
      const url = `${server.baseUrl}/speech.html?clip=${testCase.clip}`;
      await page.goto(url);

      await worker.evaluate(() => {
        self.__captions = [];
        self.__statuses = [];
        self.__translations = [];
        self.__stats = [];
      });

      const started = await startOnPage(worker, url, { audioLanguage: testCase.language, modelSize: 'base', showTranslation: true });
      check(started.ok === true, `[${testCase.language}] start capture`);

      const readyDeadline = Date.now() + 240000;
      let ready = null;
      while (Date.now() < readyDeadline) {
        const statuses = await worker.evaluate(() => self.__statuses);
        const error = statuses.find((status) => status.state === 'error');
        if (error) throw new Error(`[${testCase.language}] ${error.message}`);
        ready = statuses.find((status) => status.state === 'model-ready');
        if (ready) break;
        await sleep(500);
      }
      if (!ready) throw new Error(`[${testCase.language}] model not ready after 240 s`);
      console.log(`[${testCase.language}] model ready on ${ready.device}`);

      await page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const audio = document.getElementById('clip');
            audio.addEventListener('ended', resolve, { once: true });
            audio.play().catch(reject);
          })
      );

      const captionDeadline = Date.now() + 150000;
      let captions = [];
      let lastLength = 0;
      let lastChange = Date.now();
      let maxWords = 0;
      let vocabChecked = false;
      while (Date.now() < captionDeadline) {
        captions = await worker.evaluate(() => self.__captions);
        const words = await page.evaluate(
          () => document.getElementById('lingualens-root')?.shadowRoot?.querySelectorAll('.ll-word').length ?? 0
        );
        if (words > maxWords) maxWords = words;
        if (testCase.language === 'fr' && !vocabChecked && maxWords > 0) {
          const word = page.locator('#lingualens-root .ll-word').first();
          await word.click();
          await page.waitForFunction(
            () => {
              const t = document.getElementById('lingualens-root')?.shadowRoot?.querySelector('.ll-tooltip-translation')?.textContent ?? '…';
              return t !== '…';
            },
            null,
            { timeout: 120000 }
          );
          const tip = await page.evaluate(
            () => document.getElementById('lingualens-root').shadowRoot.querySelector('.ll-tooltip-translation').textContent
          );
          console.log(`[fr] word tooltip: "${tip}"`);
          await page.locator('#lingualens-root .ll-save').click();
          const vocabDeadline = Date.now() + 5000;
          let vocab = [];
          while (Date.now() < vocabDeadline) {
            vocab = await worker.evaluate(async () => (await chrome.storage.local.get('vocab')).vocab ?? []);
            if (vocab.length > 0) break;
            await sleep(200);
          }
          check(
            vocab.length === 1 && vocab[0].sentence.length > 0 && vocab[0].translation.length > 0,
            '[fr] clicked word saved to vocab with sentence and translation'
          );
          vocabChecked = true;
        }
        if (captions.length !== lastLength) {
          lastLength = captions.length;
          lastChange = Date.now();
        }
        if (captions.length > 0 && Date.now() - lastChange >= 15000) break;
        await sleep(500);
      }
      if (captions.length === 0) throw new Error(`[${testCase.language}] no captions`);

      const translationDeadline = Date.now() + 120000;
      let translations = [];
      while (Date.now() < translationDeadline) {
        translations = await worker.evaluate(() => self.__translations);
        if (translations.length > 0) break;
        await sleep(500);
      }
      console.log(`[${testCase.language}] translation: "${translations[0]?.translation ?? ''}"`);

      const text = captions.map((c) => c.text).join(' ');
      const wer = wordErrorRate(testCase.reference, text);
      const avgLatency = Math.round(captions.reduce((s, c) => s + c.latencyMs, 0) / captions.length);

      console.log(`[${testCase.language}] ${captions.length} caption(s), avg latency ${avgLatency} ms, WER ${wer.toFixed(2)}`);
      console.log(`[${testCase.language}] "${text}"`);

      check(captions.every((c) => c.end > c.start && c.start >= 0), `[${testCase.language}] caption times are ordered`);
      check(wer <= 0.7, `[${testCase.language}] WER ${wer.toFixed(2)} <= 0.70 (whisper-base)`);
      check(maxWords > 0, `[${testCase.language}] overlay rendered clickable words`);
      check(
        translations.length > 0 && translations.every((t) => typeof t.translation === 'string' && t.translation.length > 0),
        `[${testCase.language}] translation arrived`
      );
      check(translations.every((t) => captions.some((c) => c.id === t.id)), `[${testCase.language}] translations match caption ids`);

      const stats = await worker.evaluate(() => self.__stats);
      const last = stats[stats.length - 1];
      console.log(`[${testCase.language}] stats: ${JSON.stringify(last)}`);
      check(
        Boolean(last) && last.device === 'wasm' && last.chunkSec > 0 && last.chunkSec <= 6 && last.whisperMs > 0,
        `[${testCase.language}] stats report device, chunk length <= 6 s and latency`
      );

      await worker.evaluate(() => self.lingualens.stopCapture());

      if (testCase.language === 'fr') {
        const extensionId = new URL(worker.url()).host;
        const popup = await context.newPage();
        await popup.goto(`chrome-extension://${extensionId}/popup.html`);
        await popup.waitForFunction(() => !document.getElementById('export-srt').disabled, null, { timeout: 10000 });

        const [srtDownload] = await Promise.all([popup.waitForEvent('download'), popup.click('#export-srt')]);
        const srt = await readFile(await srtDownload.path(), 'utf8');
        check(srt.includes(' --> ') && srt.startsWith('1\n'), '[fr] SRT export has numbered timed blocks');

        const [csvDownload] = await Promise.all([popup.waitForEvent('download'), popup.click('#export-vocab')]);
        const csv = await readFile(await csvDownload.path(), 'utf8');
        check(
          csv.startsWith('#separator:comma\n#html:false\n#columns:word,translation,sentence,date\n#tags:lingualens\n') && csv.trim().split('\n').length === 5,
          '[fr] vocab CSV export is Anki-ready'
        );
        await popup.close();
      }
    }

    console.log('TRANSCRIBE E2E OK');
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
