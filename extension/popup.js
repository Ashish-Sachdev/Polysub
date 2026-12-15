import { LANGUAGES, DEFAULT_SETTINGS, languageName, resolveCaptionMode, withCaptionMode } from './languages.js';
import { segmentsToSrt } from './srt.js';
import { vocabToCsv, localDate } from './vocab.js';

const select = document.getElementById('audio-language');
const modelSelect = document.getElementById('model-size');
const modeButtons = [...document.querySelectorAll('#caption-mode button')];
const fontRange = document.getElementById('font-size');
const fontValue = document.getElementById('font-size-value');
const restartHint = document.getElementById('restart-hint');
const button = document.getElementById('toggle');
const progressEl = document.getElementById('progress');
const progressFill = document.getElementById('progress-fill');
const statusEl = document.getElementById('status');
const statsEl = document.getElementById('stats');
const cpuHint = document.getElementById('cpu-hint');
const srtButton = document.getElementById('export-srt');
const vocabButton = document.getElementById('export-vocab');

let tab = null;
let settings = { ...DEFAULT_SETTINGS };
let runningHere = false;
let startedSettings = null;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
}

function setProgress(percent) {
  if (percent === null) {
    progressEl.hidden = true;
  } else {
    progressEl.hidden = false;
    progressFill.style.width = `${percent}%`;
  }
}

function showStatusMessage(message) {
  switch (message.state) {
    case 'loading-model':
      setStatus(`Downloading model… ${message.progress}%`);
      setProgress(message.progress);
      break;
    case 'model-ready':
      setProgress(null);
      setStatus(`Listening · ${message.device}`);
      break;
    case 'ahead-active':
      setStatus('Ahead mode · captions in sync with the video');
      break;
    case 'no-audio':
      setStatus('No audio detected. Is the video playing?');
      break;
    case 'audio-resumed':
      setStatus('Listening');
      break;
    case 'language-detected':
      setStatus(`Listening · ${message.name} detected`);
      break;
    case 'language-unsupported':
      setStatus(`Detected ${message.name}. PolySub supports English and French.`, true);
      break;
    case 'language-mismatch':
      setStatus(`This sounds like ${message.name}, not ${message.expectedName}. Choose Auto-detect.`, true);
      break;
    case 'error':
      setProgress(null);
      setStatus(`Error: ${message.message}`, true);
      break;
    case 'translation-error':
      setStatus(`Translation failed: ${message.message}`, true);
      break;
    case 'stopped':
    case 'ended':
      setProgress(null);
      render({ capturing: false, tabId: null });
      break;
    default:
      break;
  }
}

function renderStats(s) {
  if (!s) {
    statsEl.hidden = true;
    cpuHint.hidden = true;
    return;
  }
  const device = s.device === 'webgpu' ? `WebGPU${s.adapter ? ` (${s.adapter})` : ''}` : s.device === 'wasm' ? 'WASM (CPU)' : 'loading';
  const parts = [device];
  if (s.mode === 'ahead') {
    if (s.language) parts.push(languageName(s.language));
    parts.push(s.model);
    parts.push('ahead mode');
    if (s.aheadLeadSec != null) parts.push(`${s.aheadLeadSec} s ready ahead`);
    if (s.passMs != null) parts.push(`window ${s.passMs} ms`);
  } else {
    if (s.language) parts.push(languageName(s.language));
    parts.push(s.model);
    if (s.lagSec != null) parts.push(`new words ~${s.lagSec} s`);
    if (s.lockedLagSec != null) parts.push(`locked ~${s.lockedLagSec} s behind`);
    if (s.gapSec > 0) parts.push(`lost ${s.gapSec} s audio`);
    if (s.passMs != null) parts.push(`pass ${s.passMs} ms`);
    if (s.bufferSec != null) parts.push(`buf ${s.bufferSec} s`);
  }
  if (s.translateMs != null) parts.push(`translate ${s.translateMs} ms${s.translateWaitMs ? ` (+${s.translateWaitMs} ms wait)` : ''}`);
  statsEl.textContent = parts.join(' · ');
  statsEl.hidden = false;
  cpuHint.hidden = !(s.device === 'wasm' && s.mode !== 'ahead');
}

function renderMode() {
  for (const button of modeButtons) {
    const active = button.dataset.mode === resolveCaptionMode(settings);
    button.setAttribute('aria-checked', String(active));
    button.classList.toggle('active', active);
  }
}

function render(state) {
  runningHere = state.capturing && state.tabId === tab?.id;
  button.textContent = runningHere ? 'Stop' : 'Start';
  button.classList.toggle('running', runningHere);
  if (!runningHere) {
    startedSettings = null;
    restartHint.hidden = true;
    renderStats(null);
  }
  if (runningHere) setStatus('Capturing this tab');
  else if (state.capturing) setStatus('Capturing another tab. Start moves it here.');
  else setStatus('Idle');
}

function updateRestartHint() {
  restartHint.hidden = !(
    runningHere &&
    startedSettings &&
    (startedSettings.audioLanguage !== settings.audioLanguage || startedSettings.modelSize !== settings.modelSize)
  );
}

async function saveSettings() {
  await chrome.runtime.sendMessage({ target: 'background', type: 'update-settings', settings });
  updateRestartHint();
}

async function refreshExports() {
  const { transcript = [] } = await chrome.storage.session.get('transcript');
  const { vocab = [] } = await chrome.storage.local.get('vocab');
  srtButton.disabled = transcript.length === 0;
  vocabButton.disabled = vocab.length === 0;
  vocabButton.textContent = vocab.length ? `Export vocab CSV (${vocab.length})` : 'Export vocab CSV';
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function today() {
  return localDate(Date.now());
}

async function init() {
  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;
  const autoOption = document.createElement('option');
  autoOption.value = 'auto';
  autoOption.textContent = 'Auto-detect';
  select.append(autoOption);
  for (const language of Object.values(LANGUAGES)) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.label;
    select.append(option);
  }
  const stored = await chrome.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) };
  select.value = settings.audioLanguage;
  modelSelect.value = settings.modelSize;
  settings = withCaptionMode(settings, resolveCaptionMode(settings));
  renderMode();
  fontRange.value = String(settings.fontSize);
  fontValue.textContent = `${settings.fontSize}px`;
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const state = await chrome.runtime.sendMessage({ target: 'background', type: 'get-state' });
  render(state);
  if (runningHere) {
    const { capture } = await chrome.storage.session.get('capture');
    startedSettings = capture?.settings ?? null;
    if (state.lastStatus) showStatusMessage(state.lastStatus);
    if (state.lastStats) renderStats(state.lastStats);
  }
  await refreshExports();
}

select.addEventListener('change', () => {
  settings = { ...settings, audioLanguage: select.value };
  saveSettings();
});

modelSelect.addEventListener('change', () => {
  settings = { ...settings, modelSize: modelSelect.value };
  saveSettings();
});

for (const button of modeButtons) {
  button.addEventListener('click', () => {
    settings = withCaptionMode(settings, button.dataset.mode);
    renderMode();
    saveSettings();
  });
}

fontRange.addEventListener('input', () => {
  fontValue.textContent = `${fontRange.value}px`;
});

fontRange.addEventListener('change', () => {
  settings = { ...settings, fontSize: Number(fontRange.value) };
  saveSettings();
});

button.addEventListener('click', async () => {
  // getMediaStreamId must be the first await so it runs inside the click's user gesture.
  if (runningHere) {
    button.disabled = true;
    await chrome.runtime.sendMessage({ target: 'background', type: 'stop' });
    button.disabled = false;
    setProgress(null);
    render({ capturing: false, tabId: null });
    refreshExports();
    return;
  }

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (error) {
    setStatus(`Can't capture this tab: ${error.message}`, true);
    return;
  }

  button.disabled = true;
  setStatus('Starting…');
  const response = await chrome.runtime.sendMessage({
    target: 'background',
    type: 'start',
    tabId: tab.id,
    streamId,
    settings
  });
  button.disabled = false;
  if (!response?.ok) {
    setStatus(`Start failed: ${response?.error ?? 'unknown error'}`, true);
    return;
  }
  startedSettings = { ...settings };
  render({ capturing: true, tabId: tab.id });
});

srtButton.addEventListener('click', async () => {
  const { transcript = [] } = await chrome.storage.session.get('transcript');
  download(`polysub-${today()}.srt`, segmentsToSrt(transcript), 'application/x-subrip');
});

vocabButton.addEventListener('click', async () => {
  const { vocab = [] } = await chrome.storage.local.get('vocab');
  download(`polysub-vocab-${today()}.csv`, vocabToCsv(vocab), 'text/csv');
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== 'popup') return false;
  if (message.type === 'status') showStatusMessage(message);
  if (message.type === 'stats') renderStats(message);
  return false;
});

chrome.storage.onChanged.addListener(() => {
  refreshExports();
});

init();
