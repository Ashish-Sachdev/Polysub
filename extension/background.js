const OFFSCREEN_URL = 'offscreen.html';
let transcriptChain = Promise.resolve();
let aheadChain = Promise.resolve();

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

async function sendToTab(tabId, message, frameId = null) {
  try {
    await chrome.tabs.sendMessage(tabId, message, frameId === null ? undefined : { frameId });
  } catch {}
}

function notifyPopup(message) {
  chrome.runtime.sendMessage({ ...message, target: 'popup' }).catch(() => {});
}

function updateTranscript(change) {
  transcriptChain = transcriptChain
    .then(async () => {
      const { transcript = [] } = await chrome.storage.session.get('transcript');
      await chrome.storage.session.set({ transcript: change(transcript) });
    })
    .catch((error) => console.error('[PolySub] transcript write failed', error));
  return transcriptChain;
}

async function updateSettings(settings) {
  const current = await getState();
  await chrome.storage.local.set({ settings });
  if (!current) return { ok: true, live: false };
  await chrome.storage.session.set({ capture: { ...current, settings } });
  await sendToTab(current.tabId, { target: 'content', type: 'config', settings });
  try {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'config', settings });
  } catch {}
  return { ok: true, live: true };
}

async function translateWord(word) {
  if (!(await hasOffscreen())) return { ok: false, error: 'Start PolySub to translate words' };
  return chrome.runtime.sendMessage({ target: 'offscreen', type: 'translate-word', word });
}

async function ensureContentScript(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { target: 'content', type: 'ping' }, { frameId: 0 });
    if (response?.documentId) return response.documentId;
  } catch {}
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] });
  const response = await chrome.tabs.sendMessage(tabId, { target: 'content', type: 'ping' }, { frameId: 0 });
  return response.documentId;
}

async function pingDocument(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { target: 'content', type: 'ping' }, { frameId: 0 });
    return response?.documentId ?? null;
  } catch {
    return null;
  }
}

async function startCapture({ tabId, streamId, settings }) {
  const current = await getState();
  if (current && current.tabId === tabId) return { ok: false, error: 'already-capturing' };
  if (current) await stopCapture();

  await ensureOffscreen();
  const documentId = await ensureContentScript(tabId);
  await sendToTab(tabId, { target: 'content', type: 'config', settings });
  await updateTranscript(() => []);
  await chrome.storage.session.remove(['lastStatus', 'lastStats']);
  await chrome.storage.session.set({ capture: { tabId, settings, documentId, mode: 'live', aheadFrameId: null } });

  const response = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', streamId, settings });
  if (!response?.ok) {
    await stopCapture();
    return { ok: false, error: response?.error ?? 'offscreen-start-failed' };
  }
  await sendToTab(tabId, { target: 'content', type: 'ahead-arm' });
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
  if (current) await sendToTab(current.tabId, { target: 'content', type: 'ahead-disarm' });
  if (current?.mode === 'ahead') await sendToTab(current.tabId, { target: 'content', type: 'status', state: 'stopped' }, current.aheadFrameId);
  if (current) await sendToTab(current.tabId, { target: 'content', type: 'status', state: 'stopped' });
  notifyPopup({ type: 'status', state: 'stopped' });
}

async function relayFromOffscreen(message) {
  if (message.type === 'stats') {
    chrome.storage.session.set({ lastStats: message });
    notifyPopup(message);
    return;
  }
  if (message.type === 'caption') updateTranscript((list) => [...list, { id: message.id, text: message.text, start: message.mediaStart ?? message.start, end: message.mediaEnd ?? message.end, translation: message.translation ?? null }]);
  if (message.type === 'caption-translation') updateTranscript((list) => list.map((s) => (s.id === message.id ? { ...s, translation: message.translation } : s)));
  if (message.type === 'status') chrome.storage.session.set({ lastStatus: message });
  const current = await getState();
  if (!current) return;
  await sendToTab(current.tabId, { ...message, target: 'content' }, current.mode === 'ahead' ? current.aheadFrameId : null);
  if (message.type === 'status') notifyPopup(message);
  if (message.type === 'status' && (message.state === 'ended' || message.state === 'error')) await stopCapture();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
    getState().then(async (state) => {
      const { lastStatus = null, lastStats = null } = await chrome.storage.session.get(['lastStatus', 'lastStats']);
      sendResponse({ capturing: Boolean(state), tabId: state?.tabId ?? null, lastStatus, lastStats });
    });
    return true;
  }

  if (message.type === 'update-settings') {
    updateSettings(message.settings).then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }

  if (message.type === 'translate-word') {
    translateWord(message.word).then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }

  // The first frame that delivers stream audio wins: stop tab capture and transcribe its audio ahead of playback.
  if (message.type === 'ahead-audio') {
    aheadChain = aheadChain
      .then(async () => {
        const current = await getState();
        if (!current || current.tabId !== sender.tab?.id) return;
        if (current.mode !== 'ahead') {
          const next = { ...current, mode: 'ahead', aheadFrameId: sender.frameId };
          await chrome.storage.session.set({ capture: next });
          await sendToTab(current.tabId, { target: 'content', type: 'status', state: 'stopped' }, 0);
          await sendToTab(current.tabId, { target: 'content', type: 'ahead-activate' }, sender.frameId);
          try {
            await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ahead-start' });
          } catch {}
          notifyPopup({ type: 'status', state: 'ahead-active' });
        } else if (sender.frameId !== current.aheadFrameId) return;
        try {
          await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ahead-audio', mediaStart: message.mediaStart, pcm: message.pcm });
        } catch {}
      })
      .catch((error) => console.error('[PolySub] ahead relay failed', error));
    return false;
  }

  if (message.type === 'ahead-position') {
    getState().then((current) => {
      if (current?.mode === 'ahead' && current.tabId === sender.tab?.id && sender.frameId === current.aheadFrameId) {
        chrome.runtime.sendMessage({ target: 'offscreen', type: 'ahead-position', time: message.time, paused: message.paused }).catch(() => {});
      }
    });
    return false;
  }

  if (message.type === 'levels' || message.type === 'live' || message.type === 'status' || message.type === 'caption' || message.type === 'caption-translation' || message.type === 'stats') {
    relayFromOffscreen(message);
    return false;
  }

  return false;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const current = await getState();
  if (current?.tabId === tabId) await stopCapture();
});

// pushState (e.g. YouTube's next video) also fires 'loading'/'complete'; only a new document means a real navigation.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'complete') return;
  const current = await getState();
  if (current?.tabId !== tabId) return;
  if ((await pingDocument(tabId)) !== current.documentId) await stopCapture();
});

async function armAhead(tabId) {
  await chrome.tabs.sendMessage(tabId, { target: 'content', type: 'ahead-arm' });
}

// Exposed for the end-to-end test, which drives capture from the service worker.
self.polysub = { startCapture, stopCapture, getState, armAhead, getMode: async () => (await getState())?.mode ?? null };
