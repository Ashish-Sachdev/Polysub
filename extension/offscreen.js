import { computeRms } from './audio/levels.js';
import { SpeechChunker } from './audio/chunker.js';
import { DropOldestQueue } from './audio/queue.js';
import { cleanTranscript } from './text.js';
import { DEFAULT_SETTINGS, getLanguage } from './languages.js';
import { createTranscriber } from './transcriber.js';
import { createTranslator } from './translator.js';

const SAMPLE_RATE = 16000;

let stream = null;
let playbackContext = null;
let processingContext = null;
let captureNode = null;
let chunker = null;
let queue = null;
let segments = [];
let session = 0;
let transcriberPromise = null;
let transcriberSize = null;
let translatorPromise = null;
let translatorKey = null;
let translationChain = Promise.resolve();
let activeSettings = null;
let activeLanguage = null;
let lastAudioAt = 0;
let noAudioWarned = false;
const NO_AUDIO_MS = 10000;
const AUDIBLE_RMS = 0.003;

function send(message) {
  chrome.runtime.sendMessage({ ...message, target: 'background' }).catch(() => {});
}

function getTranscriber(modelSize) {
  if (transcriberSize !== modelSize) {
    transcriberSize = modelSize;
    transcriberPromise = createTranscriber({
      modelSize,
      onProgress: (progress) => send({ type: 'status', state: 'loading-model', progress: Math.round(progress) })
    }).then((transcriber) => {
      send({ type: 'status', state: 'model-ready', device: transcriber.device, modelId: transcriber.modelId });
      return transcriber;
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

async function translateSegment(segment, language, chunkSession) {
  const translator = await getTranslator(language.code, language.translateTo);
  if (chunkSession !== session) return;
  const translation = await translator.translate(segment.text);
  if (chunkSession !== session) return;
  segment.translation = translation;
  send({ type: 'caption-translation', id: segment.id, translation });
}

async function transcribeChunk(chunk, language, settings, chunkSession) {
  const transcriber = await getTranscriber(settings.modelSize);
  const startedAt = performance.now();
  const raw = await transcriber.transcribe(chunk.samples, language.whisperLanguage);
  if (chunkSession !== session) return;
  const latencyMs = Math.round(performance.now() - startedAt);
  const text = cleanTranscript(raw);
  if (!text) {
    console.log(`[LinguaLens] empty transcript (${latencyMs} ms)`);
    return;
  }
  const segment = { id: segments.length, text, start: chunk.startSample / SAMPLE_RATE, end: chunk.endSample / SAMPLE_RATE, translation: null };
  segments.push(segment);
  console.log(`[LinguaLens] ${segment.start.toFixed(1)}-${segment.end.toFixed(1)} s (${latencyMs} ms): ${text}`);
  send({ type: 'caption', ...segment, latencyMs });
  if (activeSettings?.showTranslation) {
    translationChain = translationChain
      .then(() => translateSegment(segment, language, chunkSession))
      .catch((error) => send({ type: 'status', state: 'translation-error', message: String(error?.message || error) }));
  }
}

async function start(streamId, rawSettings) {
  await stop();

  const settings = { ...DEFAULT_SETTINGS, ...(rawSettings ?? {}) };
  const language = getLanguage(settings.audioLanguage);
  activeSettings = settings;
  activeLanguage = language;
  lastAudioAt = performance.now();
  noAudioWarned = false;
  session += 1;
  const chunkSession = session;
  segments = [];
  translationChain = Promise.resolve();
  chunker = new SpeechChunker();
  queue = new DropOldestQueue((chunk) => transcribeChunk(chunk, language, settings, chunkSession), {
    maxPending: 2,
    onDrop: (chunk) => console.warn(`[LinguaLens] dropped chunk at ${(chunk.startSample / SAMPLE_RATE).toFixed(1)} s to stay real time`),
    onError: (error) => {
      console.error('[LinguaLens] chunk failed', error);
      send({ type: 'status', state: 'chunk-error', message: String(error?.message || error) });
    }
  });
  getTranscriber(settings.modelSize).then(
    () => {
      if (settings.showTranslation) getTranslator(language.code, language.translateTo).catch((error) => send({ type: 'status', state: 'translation-error', message: String(error?.message || error) }));
    },
    (error) => send({ type: 'status', state: 'error', message: `Model load failed: ${String(error?.message || error)}` })
  );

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
    const frame = event.data;
    const rms = computeRms(frame);
    if (activeSettings?.debug) send({ type: 'levels', rms });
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
    const chunk = chunker?.push(frame);
    if (chunk) queue.push(chunk);
  };
  stream.getAudioTracks()[0].addEventListener('ended', () => {
    send({ type: 'status', state: 'ended' });
    stop();
  });
  send({ type: 'status', state: 'capturing' });
}

async function stop() {
  session += 1;
  activeSettings = null;
  activeLanguage = null;
  if (queue) {
    queue.clear();
    queue = null;
  }
  chunker = null;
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
    if (!activeLanguage) {
      sendResponse({ ok: false, error: 'LinguaLens is not running' });
      return false;
    }
    getTranslator(activeLanguage.code, activeLanguage.translateTo)
      .then((translator) => translator.translate(message.word))
      .then(
        (translation) => sendResponse({ ok: true, translation }),
        (error) => sendResponse({ ok: false, error: String(error?.message || error) })
      );
    return true;
  }

  return false;
});
