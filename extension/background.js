const OFFSCREEN_URL = 'offscreen.html';

async function getState() {
  const { capture } = await chrome.storage.session.get('capture');
  return capture ?? null;
}

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return contexts.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capture tab audio for on-device transcription and play it back to the user.'
  });
}

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {}
}

function notifyPopup(message) {
  chrome.runtime.sendMessage({ ...message, target: 'popup' }).catch(() => {});
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { target: 'content', type: 'ping' });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  }
}

async function startCapture({ tabId, streamId, settings }) {
  const current = await getState();
  if (current && current.tabId === tabId) return { ok: false, error: 'already-capturing' };
  if (current) await stopCapture();

  await ensureOffscreen();
  await ensureContentScript(tabId);
  await sendToTab(tabId, { target: 'content', type: 'config', settings });
  await chrome.storage.session.set({ capture: { tabId, settings } });

  const response = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', streamId, settings });
  if (!response?.ok) {
    await stopCapture();
    return { ok: false, error: response?.error ?? 'offscreen-start-failed' };
  }
  return { ok: true };
}

async function stopCapture() {
  const current = await getState();
  await chrome.storage.session.remove('capture');
  if (await hasOffscreen()) {
    try {
      await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' });
    } catch {}
    await chrome.offscreen.closeDocument();
  }
  if (current) await sendToTab(current.tabId, { target: 'content', type: 'status', state: 'stopped' });
  notifyPopup({ type: 'status', state: 'stopped' });
}

async function relayFromOffscreen(message) {
  const current = await getState();
  if (!current) return;
  await sendToTab(current.tabId, { ...message, target: 'content' });
  if (message.type === 'status') notifyPopup(message);
  if (message.type === 'status' && (message.state === 'ended' || message.state === 'error')) await stopCapture();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'background') return false;

  if (message.type === 'start') {
    startCapture(message).then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }

  if (message.type === 'stop') {
    stopCapture().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'get-state') {
    getState().then((state) => sendResponse({ capturing: Boolean(state), tabId: state?.tabId ?? null }));
    return true;
  }

  if (message.type === 'levels' || message.type === 'status' || message.type === 'caption' || message.type === 'caption-translation') {
    relayFromOffscreen(message);
    return false;
  }

  return false;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const current = await getState();
  if (current?.tabId === tabId) await stopCapture();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'loading') return;
  const current = await getState();
  if (current?.tabId === tabId) await stopCapture();
});

// Exposed for the end-to-end test, which drives capture from the service worker.
self.lingualens = { startCapture, stopCapture, getState };
