import { check, startFixtureServer, launchExtension, startOnPage } from './harness.mjs';
import { normalize, wordErrorRate } from '../../bench/wer.mjs';
import { normWord } from '../../extension/audio/streamer.js';

const REFERENCE = [
  'HE TELLS US THAT AT THIS FESTIVE SEASON OF THE YEAR WITH CHRISTMAS AND ROAST BEEF LOOMING BEFORE US SIMILES DRAWN FROM EATING AND ITS RESULTS OCCUR MOST READILY TO THE MIND',
  "HE HAS GRAVE DOUBTS WHETHER SIR FREDERICK LEIGHTON'S WORK IS REALLY GREEK AFTER ALL AND CAN DISCOVER IN IT BUT LITTLE OF ROCKY ITHACA"
].join(' ');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizedWords(text) {
  return String(text ?? '')
    .split(/\s+/)
    .map(normWord)
    .filter(Boolean);
}

function trigrams(words) {
  const set = new Set();
  for (let i = 0; i + 3 <= words.length; i += 1) set.add(words.slice(i, i + 3).join(' '));
  return set;
}

function missingWordRuns(referenceText, hypothesisText) {
  const ref = normalize(referenceText);
  const hyp = normalize(hypothesisText);
  const d = Array.from({ length: ref.length + 1 }, () => new Array(hyp.length + 1).fill(0));
  for (let i = 1; i <= ref.length; i += 1) d[i][0] = i;
  for (let j = 1; j <= hyp.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= ref.length; i += 1) {
    for (let j = 1; j <= hyp.length; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  const missing = new Array(ref.length).fill(false);
  let i = ref.length;
  let j = hyp.length;
  while (i > 0) {
    if (j > 0 && d[i][j] === d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
      i -= 1;
      j -= 1;
    } else if (d[i][j] === d[i - 1][j] + 1) {
      missing[i - 1] = true;
      i -= 1;
    } else {
      j -= 1;
    }
  }
  const runs = [];
  let run = [];
  missing.forEach((isMissing, index) => {
    if (isMissing) run.push(ref[index]);
    else if (run.length > 0) {
      runs.push(run);
      run = [];
    }
  });
  if (run.length > 0) runs.push(run);
  return runs;
}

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
    self.__stats = [];
    self.__statuses = [];
    self.__levels = [];
  });
}

function readCollectors(worker) {
  return worker.evaluate(() => ({ live: self.__live, captions: self.__captions, stats: self.__stats, levels: self.__levels }));
}

async function playClip(page) {
  return page.evaluate(() => {
    const audio = document.getElementById('clip');
    audio.currentTime = 0;
    const ended = new Promise((resolve, reject) => {
      audio.addEventListener('ended', resolve, { once: true });
      audio.play().catch(reject);
    });
    return ended;
  });
}

async function main() {
  const server = await startFixtureServer();
  const { context, worker } = await launchExtension();
  const url = `${server.baseUrl}/speech.html?clip=speech-en-long.wav`;
  try {
    await worker.evaluate(() => {
      self.__live = [];
      self.__captions = [];
      self.__stats = [];
      self.__statuses = [];
      self.__levels = [];
      chrome.runtime.onMessage.addListener((m) => {
        if (m?.target !== 'background') return false;
        const at = Date.now();
        if (m.type === 'live') self.__live.push({ ...m, at });
        if (m.type === 'caption') self.__captions.push({ ...m, at });
        if (m.type === 'stats') self.__stats.push({ ...m, at });
        if (m.type === 'status') self.__statuses.push(m);
        if (m.type === 'levels') self.__levels.push({ at, start: m.start });
        return false;
      });
    });

    const page = await context.newPage();
    await page.goto(url);

    await resetCollectors(worker);
    const settings = { audioLanguage: 'en', modelSize: 'auto', showTranslation: true, debug: true };
    const started = await startOnPage(worker, url, settings);
    check(started.ok === true, 'start capture');
    const ready = await waitForModelReady(worker);
    console.log(`model ready on ${ready.device} (${ready.modelSize})`);

    await resetCollectors(worker);
    const playStart = await page.evaluate(() => Date.now());
    const ended = playClip(page);
    await ended;
    const playEnd = await page.evaluate(() => Date.now());
    let maxBlocks = 0;
    for (let i = 0; i < 15; i += 1) {
      const blocks = await page.evaluate(
        () => document.getElementById('lingualens-root')?.shadowRoot?.querySelectorAll('.ll-caption').length ?? 0
      );
      maxBlocks = Math.max(maxBlocks, blocks);
      await sleep(200);
    }
    check(maxBlocks <= 1, `one subtitle block at a time (max ${maxBlocks})`);
    await sleep(8000);

    const { live, captions, stats, levels } = await readCollectors(worker);
    const inPlay = levels.filter((l) => l.at >= playStart && l.at <= playEnd);
    const expected = (playEnd - playStart) / 100;
    check(inPlay.length >= 0.95 * expected, `frames delivered ${inPlay.length}/${Math.round(expected)}`);
    const arrivalsGap = inPlay.length > 1 ? Math.max(...inPlay.slice(1).map((l, i) => l.at - inPlay[i].at)) : Infinity;
    check(arrivalsGap <= 500, `max gap between frames ${arrivalsGap} ms`);
    const audioSec = inPlay.length > 0 ? (inPlay[inPlay.length - 1].start + 1600 - inPlay[0].start) / 16000 : 0;
    const wallSec = inPlay.length > 1 ? (inPlay[inPlay.length - 1].at - inPlay[0].at) / 1000 : 0;
    check(audioSec >= 0.95 * wallSec, `audio clock ${audioSec.toFixed(1)} s over ${wallSec.toFixed(1)} s wall`);
    const lastStats = stats[stats.length - 1];
    check((lastStats?.gapSec ?? 0) <= 0.3, `lost audio ${lastStats?.gapSec ?? 0} s`);
    const nonEmpty = live.filter((m) => m.committedText || m.tentative);
    console.log(`live updates: ${live.length} (${nonEmpty.length} with text), captions: ${captions.length}`);
    check(nonEmpty.length > 0 && nonEmpty[0].at - playStart <= 6000, 'first live text within 6 s of speech start');
    check(nonEmpty.filter((m) => m.at < playEnd).length >= 3, 'at least 3 live updates while the speaker is still talking');
    check(
      live.some((m) => m.committedText && m.at < playEnd) || captions.some((c) => c.at < playEnd),
      'text is committed before the clip ends'
    );

    const text = captions.map((c) => c.text).join(' ');
    const missing = missingWordRuns(REFERENCE, text);
    const longestMissing = missing.reduce((max, run) => Math.max(max, run.length), 0);
    if (missing.length > 0) console.log(`missing runs: ${missing.map((run) => `[${run.join(' ')}]`).join(' ')}`);
    console.log(`longest missing run: ${longestMissing} word(s)`);
    check(longestMissing <= 3, `longest run of missing words ${longestMissing} <= 3`);

    const wer = wordErrorRate(REFERENCE, text);
    console.log(`WER ${wer.toFixed(2)}: "${text}"`);
    check(wer <= 0.45, `WER ${wer.toFixed(2)} <= 0.45`);

    let repeated = false;
    for (let i = 0; i + 1 < captions.length; i += 1) {
      const a = normalizedWords(captions[i].text);
      const b = normalizedWords(captions[i + 1].text);
      if (a.length >= 3 && b.length >= 3 && a.slice(-3).join(' ') === b.slice(0, 3).join(' ')) repeated = true;
      const shared = trigrams(b);
      for (const gram of trigrams(a)) if (shared.has(gram)) repeated = true;
    }
    check(!repeated, 'no words repeated across consecutive captions');

    await worker.evaluate(() => self.lingualens.stopCapture());

    await resetCollectors(worker);
    const restarted = await startOnPage(worker, url, { ...settings, debug: false });
    check(restarted.ok === true, 'restart capture for word lookup');
    await waitForModelReady(worker);
    await resetCollectors(worker);

    const lookupEnded = playClip(page);
    const captionDeadline = Date.now() + 150000;
    let lookupCaptions = [];
    while (Date.now() < captionDeadline) {
      lookupCaptions = await worker.evaluate(() => self.__captions);
      if (lookupCaptions.length > 0) break;
      await sleep(100);
    }
    check(lookupCaptions.length > 0, 'caption arrives for word lookup');

    const firstWord = page.locator('#lingualens-root .ll-word').first();
    const wordText = await firstWord.getAttribute('data-word');
    await firstWord.click();
    const clickAt = await page.evaluate(() => Date.now());
    await page.waitForFunction(
      () => {
        const t = document.getElementById('lingualens-root')?.shadowRoot?.querySelector('.ll-tooltip-translation')?.textContent ?? '…';
        return t !== '…';
      },
      null,
      { timeout: 120000 }
    );
    const answeredAt = await page.evaluate(() => Date.now());
    const elapsed = answeredAt - clickAt;

    const lookupStats = await worker.evaluate(() => self.__stats.filter((s) => typeof s.passMs === 'number'));
    const passMs = lookupStats.length > 0 ? lookupStats[lookupStats.length - 1].passMs : 0;
    check(elapsed <= passMs + 2000, `word lookup answered in ${elapsed} ms (pass ${passMs} ms)`);

    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => !document.getElementById('lingualens-root')?.shadowRoot?.querySelector('.ll-tooltip'),
      null,
      { timeout: 5000 }
    );
    const repeatedIndex = await page.evaluate((word) => {
      const shadow = document.getElementById('lingualens-root')?.shadowRoot;
      if (!shadow) return -1;
      return [...shadow.querySelectorAll('.ll-word')].findIndex((el) => el.dataset.word === word);
    }, wordText);
    await page.locator('#lingualens-root .ll-word').nth(repeatedIndex).click();
    const secondClickAt = await page.evaluate(() => Date.now());
    await page.waitForFunction(
      () => {
        const t = document.getElementById('lingualens-root')?.shadowRoot?.querySelector('.ll-tooltip-translation')?.textContent ?? '…';
        return t !== '…';
      },
      null,
      { timeout: 5000 }
    );
    const secondAnsweredAt = await page.evaluate(() => Date.now());
    const second = secondAnsweredAt - secondClickAt;
    check(second <= 300, 'repeat word lookup is cached');
    console.log(`repeat lookup ${second} ms`);

    await lookupEnded;
    await worker.evaluate(() => self.lingualens.stopCapture());

    console.log('STREAM E2E OK');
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
