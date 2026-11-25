import { LANGUAGES, DEFAULT_SETTINGS } from './languages.js';

const select = document.getElementById('audio-language');
const button = document.getElementById('toggle');
const statusEl = document.getElementById('status');

let tab = null;
let settings = { ...DEFAULT_SETTINGS };
let runningHere = false;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
}

function render(state) {
  runningHere = state.capturing && state.tabId === tab?.id;
  button.textContent = runningHere ? 'Stop' : 'Start';
  button.classList.toggle('running', runningHere);
  if (runningHere) setStatus('Capturing this tab');
  else if (state.capturing) setStatus('Capturing another tab. Start moves it here.');
  else setStatus('Idle');
}

async function init() {
  for (const language of Object.values(LANGUAGES)) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.label;
    select.append(option);
  }
  const stored = await chrome.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) };
  select.value = settings.audioLanguage;
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  render(await chrome.runtime.sendMessage({ target: 'background', type: 'get-state' }));
}

select.addEventListener('change', () => {
  settings = { ...settings, audioLanguage: select.value };
  chrome.storage.local.set({ settings });
});

button.addEventListener('click', async () => {
  // getMediaStreamId must be the first await so it runs inside the click's user gesture.
  if (runningHere) {
    button.disabled = true;
    await chrome.runtime.sendMessage({ target: 'background', type: 'stop' });
    button.disabled = false;
    render({ capturing: false, tabId: null });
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
  render({ capturing: true, tabId: tab.id });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== 'popup') return false;
  if (message.type === 'status' && message.state === 'stopped') render({ capturing: false, tabId: null });
  if (message.type === 'status' && message.state === 'error') setStatus(`Error: ${message.message}`, true);
  if (message.type === 'status' && message.state === 'loading-model') setStatus(`Downloading model… ${message.progress}%`);
  if (message.type === 'status' && message.state === 'model-ready') setStatus(`Listening · ${message.device}`);
  return false;
});

init();
