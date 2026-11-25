import { check, startFixtureServer, launchExtension, startOnPage } from './harness.mjs';
import { wordErrorRate } from '../../bench/wer.mjs';

const REFERENCE = [
  'HE TELLS US THAT AT THIS FESTIVE SEASON OF THE YEAR WITH CHRISTMAS AND ROAST BEEF LOOMING BEFORE US SIMILES DRAWN FROM EATING AND ITS RESULTS OCCUR MOST READILY TO THE MIND',
  "HE HAS GRAVE DOUBTS WHETHER SIR FREDERICK LEIGHTON'S WORK IS REALLY GREEK AFTER ALL AND CAN DISCOVER IN IT BUT LITTLE OF ROCKY ITHACA"
].join(' ');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForModelReady(worker) {
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const statuses = await worker.evaluate(() => self.__statuses);
    const error = statuses.find((status) => status.state === 'error');
    if (error) throw new Error(error.message);
    const ready = statuses.find((status) => status.state === 'model-ready');
    if (ready) return ready;
    await sleep(500);
  }
  throw new Error('model not ready after 240 s');
}

function resetCollectors(worker) {
  return worker.evaluate(() => {
    self.__live = [];
    self.__captions = [];
    self.__translations = [];
    self.__stats = [];
    self.__statuses = [];
    self.__levels = [];
  });
}

function readCollectors(worker) {
  return worker.evaluate(() => ({
    live: self.__live,
    captions: self.__captions,
    translations: self.__translations,
    stats: self.__stats,
    statuses: self.__statuses
  }));
}

function playClip(page) {
  return page.evaluate(() => {
    const audio = document.getElementById('clip');
    audio.currentTime = 0;
    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      audio.addEventListener('ended', () => resolve(startedAt), { once: true });
      audio.play().catch(reject);
    });
  });
}

async function installCollectors(worker) {
  await worker.evaluate(() => {
    self.__live = [];
    self.__captions = [];
    self.__translations = [];
    self.__stats = [];
    self.__statuses = [];
    self.__levels = [];
    chrome.runtime.onMessage.addListener((m) => {
      if (m?.target !== 'background') return false;
      const at = Date.now();
      if (m.type === 'live') self.__live.push({ ...m, at });
      if (m.type === 'caption') self.__captions.push({ ...m, at });
      if (m.type === 'caption-translation') self.__translations.push({ ...m, at });
      if (m.type === 'stats') self.__stats.push({ ...m, at });
      if (m.type === 'status') self.__statuses.push({ ...m, at });
      if (m.type === 'levels') self.__levels.push({ at, start: m.start });
      return false;
    });
  });
}

async function runCase(context, worker, server, { clip, settings, verify }) {
  const url = `${server.baseUrl}/speech.html?clip=${clip}`;
  const page = await context.newPage();
  await page.goto(url);
  try {
    await resetCollectors(worker);
    const started = await startOnPage(worker, url, settings);
    check(started.ok === true, `start capture (${clip})`);
    const ready = await waitForModelReady(worker);
    console.log(`model ready on ${ready.device} (${ready.modelSize})`);
    await resetCollectors(worker);
    const playStart = await playClip(page);
    await sleep(6000);
    // On CPU the last passes and translations drain after the clip ends; wait for them to settle.
    let collected = await readCollectors(worker);
    let stable = 0;
    const settleDeadline = Date.now() + 60000;
    while (Date.now() < settleDeadline && stable < 6) {
      await sleep(1000);
      const next = await readCollectors(worker);
      stable = next.captions.length === collected.captions.length && next.translations.length === collected.translations.length ? stable + 1 : 0;
      collected = next;
    }
    await verify(collected, playStart);
  } finally {
    await worker.evaluate(() => self.lingualens.stopCapture());
    await page.close();
  }
}

async function main() {
  const server = await startFixtureServer();
  const { context, worker } = await launchExtension();
  try {
    await installCollectors(worker);

    await runCase(context, worker, server, {
      clip: 'speech-en-long.wav',
      settings: { audioLanguage: 'auto', modelSize: 'auto', showTranslation: true },
      verify: async ({ captions, translations, statuses }) => {
        const detected = statuses.find((s) => s.state === 'language-detected');
        check(detected?.language === 'en', `detected English (got ${detected?.language})`);
        const text = captions.map((c) => c.text).join(' ');
        const wer = wordErrorRate(REFERENCE, text);
        console.log(`WER ${wer.toFixed(2)}: "${text}"`);
        check(captions.length > 0 && wer <= 0.45, `WER ${wer.toFixed(2)} <= 0.45`);
        check(translations.length > 0, 'caption translation en→fr arrives');
        console.log(`PASS auto English: ${captions.length} captions, ${translations.length} translations`);
      }
    });

    await runCase(context, worker, server, {
      clip: 'speech-fr.wav',
      settings: { audioLanguage: 'auto', modelSize: 'auto', showTranslation: false },
      verify: async ({ captions, statuses }) => {
        const detected = statuses.find((s) => s.state === 'language-detected');
        check(detected?.language === 'fr', `detected French (got ${detected?.language})`);
        check(captions.length > 0, `captions arrive (${captions.length})`);
        console.log(`PASS auto French: ${captions.length} captions`);
      }
    });

    await runCase(context, worker, server, {
      clip: 'speech-en-long.wav',
      settings: { audioLanguage: 'fr', modelSize: 'auto', showTranslation: false },
      verify: async ({ statuses }, playStart) => {
        const mismatch = statuses.find((s) => s.state === 'language-mismatch' && s.language === 'en' && s.expected === 'fr');
        const elapsed = mismatch ? mismatch.at - playStart : Infinity;
        check(Boolean(mismatch) && elapsed <= 15000, `mismatch warning within 15 s of playback (got ${elapsed} ms)`);
        console.log(`PASS explicit-language mismatch after ${elapsed} ms`);
      }
    });

    console.log('LANGUAGE E2E OK');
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
