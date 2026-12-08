import { FrameClassifier } from './audio/classifier.js';
import { Streamer, normWord } from './audio/streamer.js';
import { keepAfterFlush, overflowCut } from './audio/buffer.js';
import { nextWhisperJob, nextTranslateJob } from './audio/scheduler.js';
import { looksLikeHallucination } from './text.js';
import { AUTO_LANGUAGE, DEFAULT_SETTINGS, getLanguage, languageForCode, languageName } from './languages.js';
import { createTranscriber, createTranslator } from './inference-client.js';
import { base64ToFloat } from './ahead/pcm.js';
import { mergeRanges, nextWindow, keepSegments, splitLine } from './ahead/planner.js';

const SAMPLE_RATE = 16000;
// Every pass re-decodes the whole buffer (on GPU too, token by token), so keep it short to keep passes fast.
const STREAM_THRESHOLDS = {
  webgpu: { trimSec: 6, forcedTrimSec: 10, hardCapSec: 14 },
  wasm: { trimSec: 6, forcedTrimSec: 10, hardCapSec: 14 }
};

let stream = null;
let playbackContext = null;
let processingContext = null;
let captureNode = null;
let session = 0;
let transcriberPromise = null;
let transcriberSize = null;
let translatorPromise = null;
let translatorKey = null;
let stats = null;
let activeSettings = null;
let activeLanguage = null;
let lastAudioAt = 0;
let noAudioWarned = false;
const NO_AUDIO_MS = 10000;
const AUDIBLE_RMS = 0.003;
const DETECT_SPEECH_MS = 2500;
let detectState = 'idle';
let detectedCode = null;

let classifier = null;
let streamer = null;
let buffer = [];
let totalSamples = 0;
let lastFrameEnd = null;
let gapSamples = 0;
let samplesSincePass = 0;
let trailingSilenceMs = 0;
let wordJobs = [];
const wordCache = new Map();
const wordPending = new Map();
let captionJobs = [];
let passLatencyMs = 0;
const wakers = new Set();
let transcriber = null;
let captureStartEpochMs = 0;

let aheadMode = false;
let aheadAudio = [];
let aheadDone = [];
let aheadPlayback = 0;
let aheadCaptionId = 100000;

function send(message) {
  chrome.runtime.sendMessage({ ...message, target: 'background' }).catch(() => {});
}

function sendStats() {
  if (stats) send({ type: 'stats', ...stats });
}

function notify() {
  for (const w of wakers) w();
  wakers.clear();
}

function waitForWork() {
  return new Promise((resolve) => {
    wakers.add(resolve);
    setTimeout(resolve, 250);
  });
}

function speechMsInBuffer() {
  return buffer.filter((e) => e.speech).length * 100;
}

function minStepSamples() {
  return transcriber?.device === 'webgpu' ? 8000 : 16000;
}

function flushDue() {
  return trailingSilenceMs >= 800 && streamer && (streamer.line.words.length > 0 || streamer.tentative.length > 0);
}

// In auto mode, nothing is transcribed until the language is known; forcing the wrong one makes Whisper translate.
function passDue() {
  if (!activeLanguage) return false;
  if (!transcriber || buffer.length === 0) return false;
  return flushDue() || (samplesSincePass >= minStepSamples() && speechMsInBuffer() >= 300);
}

function detectDue() {
  return detectState === 'pending' && Boolean(transcriber) && speechMsInBuffer() >= DETECT_SPEECH_MS;
}

function handleEvents(events) {
  for (const e of events) {
    if (e.type === 'live') {
      if (e.committedEndSec != null && stats) {
        stats.lockedLagSec = Number((totalSamples / SAMPLE_RATE - e.committedEndSec).toFixed(1));
      }
      send({
        type: 'live',
        lineId: e.lineId,
        committedText: e.committedText,
        tentative: e.tentative,
        committedEndSec: e.committedEndSec
      });
    } else if (e.type === 'caption') {
      send({
        type: 'caption',
        id: e.id,
        text: e.text,
        start: e.start,
        end: e.end,
        translation: null,
        wallStartMs: captureStartEpochMs + e.start * 1000,
        wallEndMs: captureStartEpochMs + e.end * 1000
      });
      if (activeSettings?.showTranslation) captionJobs.push({ id: e.id, text: e.text, queuedAt: performance.now() });
    }
  }
}

function trimBuffer(trimToSec, bufferStartSample) {
  if (trimToSec == null) return;
  const cut = bufferStartSample + Math.round(trimToSec * SAMPLE_RATE);
  buffer = buffer.filter((e) => e.start + e.frame.length > cut);
}

function getTranscriber(modelSize) {
  if (transcriberSize !== modelSize) {
    transcriberSize = modelSize;
    transcriberPromise = createTranscriber({
      modelSize,
      onProgress: (progress) => send({ type: 'status', state: 'loading-model', progress: Math.round(progress) })
    });
    transcriberPromise.catch(() => {
      transcriberSize = null;
    });
  }
  return transcriberPromise;
}

function getTranslator(from, to) {
  const key = `${from}-${to}`;
  if (translatorKey !== key) {
    translatorKey = key;
    translatorPromise = createTranslator(from, to);
    translatorPromise.catch(() => {
      translatorKey = null;
    });
  }
  return translatorPromise;
}

async function runPass(mySession) {
  const snapshot = buffer.slice();
  if (snapshot.length === 0) return;
  const bufferStartSample = snapshot[0].start;
  const length = snapshot.reduce((s, e) => s + e.frame.length, 0);
  const samples = new Float32Array(length);
  let o = 0;
  for (const e of snapshot) {
    samples.set(e.frame, o);
    o += e.frame.length;
  }
  const flush = flushDue();
  const speechSec = speechMsInBuffer() / 1000;
  samplesSincePass = 0;
  const t0 = performance.now();
  const output = await transcriber.transcribeTimestamped(samples, activeLanguage.whisperLanguage);
  const latency = performance.now() - t0;
  if (mySession !== session) return;
  passLatencyMs = passLatencyMs === 0 ? latency : 0.7 * passLatencyMs + 0.3 * latency;
  // The classifier can under-count speech; never judge the word rate on less than half the buffer.
  if (!looksLikeHallucination(output.text, Math.max(speechSec, length / SAMPLE_RATE / 2))) {
    const { events, trimToSec } = streamer.update({
      chunks: output.chunks,
      bufferStartSec: bufferStartSample / SAMPLE_RATE,
      bufferSec: length / SAMPLE_RATE,
      nowMs: performance.now(),
      flush
    });
    handleEvents(events);
    trimBuffer(trimToSec, bufferStartSample);
  } else if (flush) {
    handleEvents(streamer.reset());
  }
  if (flush) buffer = keepAfterFlush(buffer, bufferStartSample + length);
  const capped = overflowCut(buffer, streamer.options.hardCapSec + 2);
  if (capped) {
    handleEvents(streamer.reset());
    buffer = capped;
    if (stats) stats.overflowResets = (stats.overflowResets ?? 0) + 1;
    console.warn('[LinguaLens] buffer overflow; dropped stale audio');
  }
  if (stats) {
    stats.passMs = Math.round(latency);
    stats.bufferSec = Number((length / SAMPLE_RATE).toFixed(1));
    // How far the newest text on screen trails the live audio.
    stats.lagSec = Number(((totalSamples - (bufferStartSample + length)) / SAMPLE_RATE).toFixed(1));
    stats.gapSec = Number((gapSamples / SAMPLE_RATE).toFixed(1));
    sendStats();
  }
}

function applyDetectedLanguage(code) {
  const name = languageName(code ?? 'und');
  if (activeSettings.audioLanguage === AUTO_LANGUAGE) {
    const lang = languageForCode(code);
    if (lang) {
      activeLanguage = lang;
      send({ type: 'status', state: 'language-detected', language: code, name });
      if (activeSettings.showTranslation) {
        getTranslator(lang.code, lang.translateTo).catch((error) => send({ type: 'status', state: 'translation-error', message: String(error?.message || error) }));
      }
    } else {
      send({ type: 'status', state: 'language-unsupported', language: code, name });
    }
  } else if (code && code !== activeLanguage.code) {
    send({ type: 'status', state: 'language-mismatch', expected: activeLanguage.code, expectedName: languageName(activeLanguage.code), language: code, name });
  }
  if (stats) {
    stats.language = code;
    sendStats();
  }
}

async function runDetect(mySession) {
  const tail = buffer.slice(-50);
  const length = tail.reduce((s, e) => s + e.frame.length, 0);
  const samples = new Float32Array(length);
  let o = 0;
  for (const e of tail) {
    samples.set(e.frame, o);
    o += e.frame.length;
  }
  const code = await transcriber.detectLanguage(samples);
  if (mySession !== session) return;
  detectState = 'done';
  detectedCode = code;
  applyDetectedLanguage(code);
}

function aheadRanges() {
  return mergeRanges(aheadAudio.map((a) => ({ start: a.start, end: a.start + a.samples.length / SAMPLE_RATE })));
}

function aheadSlice(start, end) {
  const samples = new Float32Array(Math.max(0, Math.round((end - start) * SAMPLE_RATE)));
  for (const entry of aheadAudio) {
    const entryStart = entry.start;
    const entryEnd = entry.start + entry.samples.length / SAMPLE_RATE;
    const overlapStart = Math.max(start, entryStart);
    const overlapEnd = Math.min(end, entryEnd);
    if (overlapStart >= overlapEnd) continue;
    const to = Math.round((overlapStart - start) * SAMPLE_RATE);
    const from = Math.round((overlapStart - entryStart) * SAMPLE_RATE);
    const count = Math.min(Math.round((overlapEnd - overlapStart) * SAMPLE_RATE), samples.length - to, entry.samples.length - from);
    if (count > 0) samples.set(entry.samples.subarray(from, from + count), to);
  }
  return samples;
}

function aheadDetectDue() {
  return aheadMode && detectState === 'pending' && Boolean(transcriber) && aheadRanges().some((r) => r.end - Math.max(r.start, aheadPlayback) >= 3);
}

async function runAheadDetect(mySession) {
  const r = aheadRanges().find((x) => x.end - Math.max(x.start, aheadPlayback) >= 3);
  const from = Math.max(r.start, aheadPlayback);
  const code = await transcriber.detectLanguage(aheadSlice(from, Math.min(r.end, from + 5)));
  if (mySession !== session) return;
  detectState = 'done';
  detectedCode = code;
  applyDetectedLanguage(code);
}

async function runAheadWindow(mySession, window) {
  const samples = aheadSlice(window.start, window.end);
  const length = window.end - window.start;
  let rms = 0;
  for (const s of samples) rms += s * s;
  rms = Math.sqrt(rms / Math.max(1, samples.length));
  // Silence: nothing to caption, and Whisper would only hallucinate.
  if (rms < 0.003) {
    aheadDone.push({ start: window.start, end: window.end });
    return;
  }
  const t0 = performance.now();
  const output = await transcriber.transcribeTimestamped(samples, activeLanguage.whisperLanguage);
  if (mySession !== session) return;
  const { kept, coveredUntil } = keepSegments(output.chunks, length, window.moreAudioAfter);
  aheadDone.push({ start: window.start, end: window.start + coveredUntil });
  for (const chunk of kept) {
    const text = chunk.text.trim();
    const segStart = window.start + chunk.timestamp[0];
    const segEnd = window.start + chunk.timestamp[1];
    if (!text || looksLikeHallucination(text, Math.max(0.5, segEnd - segStart))) continue;
    for (const line of splitLine({ start: segStart, end: segEnd, text })) {
      const id = aheadCaptionId++;
      send({ type: 'caption', id, text: line.text, start: line.start, end: line.end, mediaStart: line.start, mediaEnd: line.end, ahead: true, translation: null });
      if (activeSettings?.showTranslation) captionJobs.push({ id, text: line.text, queuedAt: performance.now() });
    }
  }
  if (stats) {
    stats.passMs = Math.round(performance.now() - t0);
    stats.bufferSec = Number(length.toFixed(1));
    const covering = mergeRanges(aheadDone).find((d) => d.start <= aheadPlayback + 0.5 && d.end > aheadPlayback);
    stats.aheadLeadSec = covering ? Number((covering.end - aheadPlayback).toFixed(1)) : 0;
    sendStats();
  }
  notify();
}

async function runCaptionJob(mySession) {
  // Newest first: that is the line on screen; older ones drain when no pass is due.
  const job = captionJobs.pop();
  const translator = await getTranslator(activeLanguage.code, activeLanguage.translateTo);
  const t0 = performance.now();
  const translation = await translator.translate(job.text);
  if (mySession !== session) return;
  if (stats) {
    stats.translateMs = Math.round(performance.now() - t0);
    stats.translateWaitMs = Math.round(t0 - job.queuedAt);
    sendStats();
  }
  send({ type: 'caption-translation', id: job.id, translation });
}

async function runWordJob() {
  const job = wordJobs.shift();
  try {
    const translator = await getTranslator(activeLanguage.code, activeLanguage.translateTo);
    const translation = await translator.translate(job.word);
    wordCache.set(job.key, translation);
    job.resolve({ ok: true, translation });
  } catch (error) {
    job.resolve({ ok: false, error: String(error?.message || error) });
  } finally {
    wordPending.delete(job.key);
  }
}

async function whisperLoop(mySession) {
  while (mySession === session) {
    let aheadNext = null;
    if (!aheadMode) {
      if (streamer) handleEvents(streamer.tick(performance.now(), passLatencyMs));
      if (trailingSilenceMs >= 2000 && buffer.length > 0 && speechMsInBuffer() < 300 && streamer && streamer.line.words.length === 0 && streamer.tentative.length === 0) buffer = [];
    }
    let job = null;
    if (aheadMode) {
      if (aheadDetectDue()) job = 'ahead-detect';
      else if (activeLanguage) {
        const w = nextWindow({ available: aheadRanges(), done: aheadDone, playback: aheadPlayback });
        if (w) {
          job = 'ahead-window';
          aheadNext = w;
        }
      }
    } else {
      job = nextWhisperJob({ detect: detectDue(), passDue: passDue() });
    }
    if (!job) {
      await waitForWork();
      continue;
    }
    try {
      if (job === 'ahead-detect') await runAheadDetect(mySession);
      else if (job === 'ahead-window') await runAheadWindow(mySession, aheadNext);
      else if (job === 'detect') await runDetect(mySession);
      else await runPass(mySession);
    } catch (error) {
      console.error('[LinguaLens] job failed', job, error);
      if (job === 'detect' || job === 'ahead-detect') detectState = 'done';
      send({ type: 'status', state: 'chunk-error', message: String(error?.message || error) });
    }
  }
}

async function translateLoop(mySession) {
  while (mySession === session) {
    const job = nextTranslateJob({ words: wordJobs.length, captions: activeLanguage ? captionJobs.length : 0 });
    if (!job) {
      await waitForWork();
      continue;
    }
    try {
      if (job === 'word') await runWordJob();
      else await runCaptionJob(mySession);
    } catch (error) {
      console.error('[LinguaLens] translation job failed', error);
      send({ type: 'status', state: 'translation-error', message: String(error?.message || error) });
    }
  }
}

function translateWord(word) {
  if (!activeLanguage) return Promise.resolve({ ok: false, error: 'LinguaLens is not running' });
  const key = `${activeLanguage.code}|${activeLanguage.translateTo}|${normWord(word)}`;
  if (wordCache.has(key)) return Promise.resolve({ ok: true, translation: wordCache.get(key), cached: true });
  if (wordPending.has(key)) return wordPending.get(key);
  const promise = new Promise((resolve) => wordJobs.push({ word, resolve, key }));
  wordPending.set(key, promise);
  notify();
  return promise;
}

async function start(streamId, rawSettings) {
  await stop();

  const settings = { ...DEFAULT_SETTINGS, ...(rawSettings ?? {}) };
  const language = settings.audioLanguage === AUTO_LANGUAGE ? null : getLanguage(settings.audioLanguage);
  activeSettings = settings;
  activeLanguage = language;
  detectState = 'pending';
  detectedCode = null;
  lastAudioAt = performance.now();
  noAudioWarned = false;
  session += 1;
  const chunkSession = session;
  classifier = new FrameClassifier();
  streamer = new Streamer();
  buffer = [];
  totalSamples = 0;
  lastFrameEnd = null;
  gapSamples = 0;
  samplesSincePass = 0;
  trailingSilenceMs = 0;
  wordJobs = [];
  captionJobs = [];
  passLatencyMs = 0;
  transcriber = null;
  aheadMode = false;
  aheadAudio = [];
  aheadDone = [];
  aheadPlayback = 0;
  aheadCaptionId = 100000;
  captureStartEpochMs = Date.now();
  stats = { device: null, adapter: '', model: settings.modelSize, language: null, passMs: null, bufferSec: null, lagSec: null, lockedLagSec: null, gapSec: 0, translateMs: null, translateWaitMs: null, overflowResets: 0, mode: 'live', aheadLeadSec: null };
  getTranscriber(settings.modelSize).then(async (loaded) => {
    transcriber = loaded;
    streamer = new Streamer(STREAM_THRESHOLDS[loaded.device] ?? STREAM_THRESHOLDS.wasm);
    stats.model = loaded.modelSize;
    if (language && settings.showTranslation) {
      try {
        await getTranslator(language.code, language.translateTo);
      } catch (error) {
        send({ type: 'status', state: 'translation-error', message: String(error?.message || error) });
      }
    }
    if (chunkSession !== session) return;
    stats.device = loaded.device;
    stats.adapter = loaded.adapterLabel;
    send({ type: 'status', state: 'model-ready', device: loaded.device, adapter: loaded.adapterLabel, modelId: loaded.modelId, modelSize: loaded.modelSize });
    sendStats();
    whisperLoop(chunkSession);
    translateLoop(chunkSession);
  }, (error) => send({ type: 'status', state: 'error', message: `Model load failed: ${String(error?.message || error)}` }));

  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false
  });

  // Tab capture mutes the tab; play the stream back so the user still hears it.
  playbackContext = new AudioContext();
  playbackContext.createMediaStreamSource(stream).connect(playbackContext.destination);

  processingContext = new AudioContext({ sampleRate: 16000 });
  await processingContext.audioWorklet.addModule('worklet.js');
  const source = processingContext.createMediaStreamSource(stream);
  captureNode = new AudioWorkletNode(processingContext, 'pcm-capture');
  const silent = processingContext.createGain();
  silent.gain.value = 0;
  source.connect(captureNode);
  captureNode.connect(silent);
  silent.connect(processingContext.destination);

  captureNode.port.onmessage = (event) => {
    const { frame, start } = event.data;
    if (lastFrameEnd !== null && start > lastFrameEnd) gapSamples += start - lastFrameEnd;
    lastFrameEnd = start + frame.length;
    const { rms, speech, trailingSilenceMs: silence } = classifier.push(frame);
    trailingSilenceMs = silence;
    if (activeSettings?.debug) send({ type: 'levels', rms, start });
    const now = performance.now();
    if (rms >= AUDIBLE_RMS) {
      lastAudioAt = now;
      if (noAudioWarned) {
        noAudioWarned = false;
        send({ type: 'status', state: 'audio-resumed' });
      }
    } else if (!noAudioWarned && now - lastAudioAt >= NO_AUDIO_MS) {
      noAudioWarned = true;
      send({ type: 'status', state: 'no-audio' });
    }
    buffer.push({ frame, speech, start });
    totalSamples = lastFrameEnd;
    samplesSincePass += frame.length;
    // Never let the buffer grow past 30 s (Whisper's window), even if trimming falls behind.
    while (buffer.length > 300) buffer.shift();
    notify();
  };
  stream.getAudioTracks()[0].addEventListener('ended', () => {
    send({ type: 'status', state: 'ended' });
    stop();
  });
  send({ type: 'status', state: 'capturing' });
}

async function stopAudioGraph() {
  if (captureNode) {
    captureNode.port.onmessage = null;
    captureNode.disconnect();
    captureNode = null;
  }
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (playbackContext) {
    await playbackContext.close();
    playbackContext = null;
  }
  if (processingContext) {
    await processingContext.close();
    processingContext = null;
  }
}

async function stop() {
  session += 1;
  classifier = null;
  streamer = null;
  buffer = [];
  wordJobs.forEach((j) => j.resolve({ ok: false, error: 'LinguaLens stopped' }));
  wordJobs = [];
  wordPending.clear();
  captionJobs = [];
  transcriber = null;
  aheadMode = false;
  aheadAudio = [];
  aheadDone = [];
  aheadPlayback = 0;
  aheadCaptionId = 100000;
  notify();
  stats = null;
  activeSettings = null;
  activeLanguage = null;
  await stopAudioGraph();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false;

  if (message.type === 'start') {
    start(message.streamId, message.settings).then(
      () => sendResponse({ ok: true }),
      (error) => {
        const text = String(error?.message || error);
        send({ type: 'status', state: 'error', message: text });
        sendResponse({ ok: false, error: text });
      }
    );
    return true;
  }

  if (message.type === 'ahead-start') {
    aheadMode = true;
    stopAudioGraph();
    buffer = [];
    streamer = new Streamer(STREAM_THRESHOLDS[transcriber?.device] ?? STREAM_THRESHOLDS.wasm);
    if (stats) {
      stats.mode = 'ahead';
      sendStats();
    }
    notify();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'ahead-audio') {
    aheadAudio.push({ start: message.mediaStart, samples: base64ToFloat(message.pcm) });
    aheadAudio.sort((a, b) => a.start - b.start);
    notify();
    return false;
  }

  if (message.type === 'ahead-position') {
    aheadPlayback = message.time ?? aheadPlayback;
    notify();
    return false;
  }

  if (message.type === 'stop') {
    stop().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'config') {
    if (activeSettings) activeSettings = { ...activeSettings, ...message.settings };
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'translate-word') {
    translateWord(message.word).then(sendResponse);
    return true;
  }

  if (message.type === 'reset-stream') {
    if (streamer) {
      handleEvents(streamer.reset());
      buffer = [];
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
