import { tokenize } from './tokenize.js';
import { pickTarget, overlayPosition, avoidRect } from './layout.js';
import { addVocabEntry } from '../vocab.js';

export function createOverlay() {
  let host = null;
  let shadow = null;
  let rootEl = null;
  let statusEl = null;
  let captionsEl = null;
  let debugEl = null;
  let levelEl = null;
  let tooltipEl = null;
  let pausedQueue = null;
  let liveEl = null;
  let liveLineId = null;
  let pausedLive = null;
  let settings = { showTranslation: true, fontSize: 28, debug: false };
  let repositionTimer = null;
  let statusTimer = null;
  let aheadCaptions = [];
  let aheadTimer = null;
  let shownAheadId = null;
  const CAPTION_TTL_MS = 7000;
  const MAX_CAPTIONS = 1;
  const AHEAD_HOLD_S = 0.6;

  function collectCandidates() {
    return [...document.querySelectorAll('video')]
      .map((el) => ({ kind: 'video', el }))
      .concat([...document.querySelectorAll('iframe')].map((el) => ({ kind: 'iframe', el })))
      .map(({ kind, el }) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          kind,
          rect: { left: r.left, top: r.top, width: r.width, height: r.height },
          visible: r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        };
      });
  }

  function nativeCaptionRect() {
    // Sites' own captions (YouTube, video.js, Shaka, Plyr) sit where ours would; stack above them.
    const SELECTORS = ['.ytp-caption-window-container .caption-window', '.vjs-text-track-display', '.shaka-text-container', '.plyr__captions', '[class*="caption-window"]'];
    let top = Infinity;
    let bottom = -Infinity;
    for (const selector of SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (!el.textContent.trim()) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.top + rect.height);
      }
    }
    return top === Infinity ? null : { top, height: bottom - top };
  }

  function mountPoint() {
    const fs = document.fullscreenElement;
    return fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
  }

  function reposition() {
    if (!host) return;
    const parent = mountPoint();
    if (host.parentNode !== parent) parent.append(host);
    const fs = document.fullscreenElement;
    const rect = fs
      ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
      : pickTarget(collectCandidates());
    const pos = avoidRect(overlayPosition(rect, { width: window.innerWidth, height: window.innerHeight }), nativeCaptionRect(), {
      width: window.innerWidth,
      height: window.innerHeight
    });
    rootEl.style.left = `${pos.left}px`;
    rootEl.style.bottom = `${pos.bottom}px`;
    rootEl.style.maxWidth = `${pos.maxWidth}px`;
  }

  function applySettings() {
    if (!rootEl) return;
    rootEl.style.setProperty('--ll-font', `${settings.fontSize}px`);
    rootEl.classList.toggle('ll-hide-translation', !settings.showTranslation);
    rootEl.classList.toggle('ll-mode-translation', settings.captionMode === 'translation');
    debugEl.hidden = !settings.debug;
  }

  function ensureOverlay() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'polysub-root';
    host.style.cssText = 'all: initial;';
    shadow = host.attachShadow({ mode: 'open' });
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('content.css');
    rootEl = document.createElement('div');
    rootEl.className = 'll-root';
    statusEl = document.createElement('div');
    statusEl.className = 'll-status';
    statusEl.hidden = true;
    captionsEl = document.createElement('div');
    captionsEl.className = 'll-captions';
    rootEl.append(statusEl, captionsEl);
    debugEl = document.createElement('div');
    debugEl.className = 'll-debug';
    levelEl = document.createElement('span');
    levelEl.className = 'level';
    levelEl.textContent = 'RMS 0.000';
    debugEl.append(levelEl);
    shadow.append(link, rootEl, debugEl);
    shadow.addEventListener('click', (event) => {
      const span = event.target.closest?.('.ll-word');
      if (span) {
        event.stopPropagation();
        openTooltip(span);
        return;
      }
      if (!event.target.closest?.('.ll-tooltip')) closeTooltip();
    });
    mountPoint().append(host);
    applySettings();
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    document.addEventListener('fullscreenchange', reposition);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('click', closeTooltip);
    repositionTimer = setInterval(reposition, 1000);
  }

  function removeOverlay() {
    clearInterval(aheadTimer);
    aheadTimer = null;
    aheadCaptions = [];
    shownAheadId = null;
    if (!host) return;
    clearInterval(repositionTimer);
    clearTimeout(statusTimer);
    window.removeEventListener('resize', reposition);
    window.removeEventListener('scroll', reposition, true);
    document.removeEventListener('fullscreenchange', reposition);
    pausedQueue = null;
    liveEl = null;
    liveLineId = null;
    pausedLive = null;
    closeTooltip();
    document.removeEventListener('keydown', onKeydown);
    document.removeEventListener('click', closeTooltip);
    host.remove();
    host = null;
    shadow = null;
    rootEl = null;
    statusEl = null;
    captionsEl = null;
    debugEl = null;
    levelEl = null;
    tooltipEl = null;
  }

  function showStatus(text, { autoHideMs = 0 } = {}) {
    ensureOverlay();
    clearTimeout(statusTimer);
    statusEl.textContent = text;
    statusEl.hidden = false;
    if (autoHideMs > 0) {
      statusTimer = setTimeout(() => {
        if (statusEl) statusEl.hidden = true;
      }, autoHideMs);
    }
  }

  function renderLive(message) {
    if (pausedQueue) {
      pausedLive = message;
      return;
    }
    ensureOverlay();
    statusEl.hidden = true;
    const hasText = Boolean(message.committedText || message.tentative);
    if (!liveEl || liveLineId !== message.lineId) {
      if (!hasText) return;
      liveEl = document.createElement('div');
      liveEl.className = 'll-caption ll-live';
      liveEl.dataset.id = String(message.lineId);
      captionsEl.append(liveEl);
      liveLineId = message.lineId;
    }
    liveEl.replaceChildren();
    const original = document.createElement('div');
    original.className = 'll-original';
    for (const token of tokenize(message.committedText)) {
      if (token.word === null) {
        original.append(document.createTextNode(token.text));
        continue;
      }
      const span = document.createElement('span');
      span.className = 'll-word';
      span.dataset.word = token.word;
      span.textContent = token.text;
      original.append(span);
    }
    if (message.tentative) {
      if (message.committedText) original.append(document.createTextNode(' '));
      const t = document.createElement('span');
      t.className = 'll-tentative';
      t.textContent = message.tentative;
      original.append(t);
    }
    liveEl.append(original);
    while (captionsEl.children.length > 1) captionsEl.firstElementChild.remove();
  }

  function buildCaption(message) {
    const caption = document.createElement('div');
    caption.className = 'll-caption';
    caption.dataset.id = String(message.id);
    const original = document.createElement('div');
    original.className = 'll-original';
    for (const token of tokenize(message.text)) {
      if (token.word === null) {
        original.append(document.createTextNode(token.text));
        continue;
      }
      const span = document.createElement('span');
      span.className = 'll-word';
      span.dataset.word = token.word;
      span.textContent = token.text;
      original.append(span);
    }
    const translation = document.createElement('div');
    translation.className = 'll-translation';
    translation.textContent = message.translation ?? '';
    caption.append(original, translation);
    return caption;
  }

  function currentVideo() {
    let best = null;
    let bestArea = 0;
    for (const video of document.querySelectorAll('video')) {
      const rect = video.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = video;
      }
    }
    return best;
  }

  function aheadCaptionAt(t) {
    let found = null;
    for (const caption of aheadCaptions) {
      if (caption.mediaStart > t + 0.05) break;
      if (t < caption.mediaEnd + AHEAD_HOLD_S) found = caption;
    }
    return found;
  }

  // Ahead mode: captions are known before the video reaches them; show whichever one covers the current video time.
  function tickAhead() {
    if (pausedQueue) return;
    const video = currentVideo();
    if (!video) return;
    const caption = aheadCaptionAt(video.currentTime);
    if (caption && caption.id !== shownAheadId) {
      ensureOverlay();
      statusEl.hidden = true;
      captionsEl.replaceChildren(buildCaption(caption));
      shownAheadId = caption.id;
    } else if (!caption && shownAheadId !== null) {
      captionsEl.replaceChildren();
      shownAheadId = null;
    }
  }

  function addAheadCaption(message) {
    const entry = {
      id: message.id,
      text: message.text,
      mediaStart: message.mediaStart,
      mediaEnd: message.mediaEnd,
      translation: message.translation ?? null
    };
    const index = aheadCaptions.findIndex((caption) => caption.mediaStart > entry.mediaStart);
    if (index === -1) aheadCaptions.push(entry);
    else aheadCaptions.splice(index, 0, entry);
    if (!aheadTimer) aheadTimer = setInterval(tickAhead, 100);
    tickAhead();
  }

  function addCaption(message) {
    ensureOverlay();
    statusEl.hidden = true;
    const caption = buildCaption(message);
    if (liveEl && String(message.id) === liveEl.dataset.id) {
      liveEl.replaceWith(caption);
      liveEl = null;
      liveLineId = null;
    }
    captionsEl.append(caption);
    while (captionsEl.children.length > 1) captionsEl.firstElementChild.remove();
    // Keep the last line up until new words arrive, so text never blinks out between passes.
    const expire = () => {
      if (pausedQueue || (caption === captionsEl?.lastElementChild && !liveEl)) {
        setTimeout(expire, 1000);
        return;
      }
      caption.remove();
    };
    setTimeout(expire, CAPTION_TTL_MS);
  }

  function setTranslation(message) {
    if (pausedQueue) {
      const queued = pausedQueue.find((m) => m.id === message.id);
      if (queued) queued.translation = message.translation;
    }
    if (!captionsEl) return;
    const caption = captionsEl.querySelector(`.ll-caption[data-id="${message.id}"]`);
    if (caption) caption.querySelector('.ll-translation').textContent = message.translation;
  }

  function closeTooltip() {
    if (tooltipEl) tooltipEl.remove();
    tooltipEl = null;
    if (pausedQueue) {
      const queued = pausedQueue;
      pausedQueue = null;
      queued.slice(-MAX_CAPTIONS).forEach((message) => addCaption(message));
    }
    if (pausedLive) {
      const m = pausedLive;
      pausedLive = null;
      renderLive(m);
    }
    if (aheadTimer) tickAhead();
  }

  function onKeydown(event) {
    if (event.key === 'Escape') closeTooltip();
  }

  async function saveWord(entry, button) {
    const { vocab = [] } = await chrome.storage.local.get('vocab');
    await chrome.storage.local.set({ vocab: addVocabEntry(vocab, entry) });
    button.textContent = 'Saved ✓';
    button.disabled = true;
  }

  function openTooltip(span) {
    closeTooltip();
    pausedQueue = pausedQueue ?? [];
    const word = span.dataset.word;
    const sentence = span.closest('.ll-original').textContent;
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'll-tooltip';
    const wordEl = document.createElement('strong');
    wordEl.textContent = word;
    const translationEl = document.createElement('span');
    translationEl.className = 'll-tooltip-translation';
    translationEl.textContent = '…';
    const saveButton = document.createElement('button');
    saveButton.type = 'button';
    saveButton.className = 'll-save';
    saveButton.textContent = 'Save';
    saveButton.disabled = true;
    tooltipEl.append(wordEl, translationEl, saveButton);
    shadow.append(tooltipEl);
    const rect = span.getBoundingClientRect();
    tooltipEl.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
    tooltipEl.style.top = `${Math.round(rect.top - 8)}px`;
    tooltipEl.addEventListener('click', (event) => event.stopPropagation());

    const current = tooltipEl;
    chrome.runtime.sendMessage({ target: 'background', type: 'translate-word', word }).then(
      (response) => {
        if (tooltipEl !== current) return;
        if (!response?.ok) {
          translationEl.textContent = response?.error ?? 'Translation failed';
          return;
        }
        translationEl.textContent = response.translation;
        saveButton.disabled = false;
        saveButton.addEventListener('click', (event) => {
          event.stopPropagation();
          saveWord({ word, translation: response.translation, sentence, language: settings.audioLanguage ?? null, savedAt: new Date().toISOString() }, saveButton);
        });
      },
      (error) => {
        if (tooltipEl === current) translationEl.textContent = String(error?.message || error);
      }
    );
  }

  function handle(message) {
    if (message.type === 'config') {
      settings = { ...settings, ...message.settings };
      applySettings();
      return;
    }
    if (message.type === 'levels') {
      if (!settings.debug) return;
      ensureOverlay();
      levelEl.textContent = `RMS ${message.rms.toFixed(3)}`;
      return;
    }
    if (message.type === 'status') {
      if (message.state === 'stopped' || message.state === 'ended') {
        removeOverlay();
      } else if (message.state === 'loading-model') {
        showStatus(`Downloading model… ${message.progress}%`);
      } else if (message.state === 'model-ready') {
        showStatus(`Listening · ${message.device}`, { autoHideMs: 2500 });
      } else if (message.state === 'capturing') {
        showStatus('Loading model…');
      } else if (message.state === 'error') {
        showStatus(`PolySub: ${message.message}`);
      } else if (message.state === 'translation-error') {
        console.warn('[PolySub] translation failed', message.message);
      } else if (message.state === 'chunk-error') {
        console.warn('[PolySub] a chunk failed to transcribe', message.message);
      } else if (message.state === 'no-audio') {
        showStatus('No audio detected. Is the video playing?');
      } else if (message.state === 'audio-resumed') {
        if (statusEl) statusEl.hidden = true;
      } else if (message.state === 'language-detected') {
        showStatus(`${message.name} detected`, { autoHideMs: 2500 });
      } else if (message.state === 'language-unsupported') {
        showStatus(`Detected ${message.name}. PolySub supports English and French.`);
      } else if (message.state === 'language-mismatch') {
        showStatus(`This sounds like ${message.name}. Set Audio language to Auto-detect or ${message.name}.`, { autoHideMs: 10000 });
      }
      return;
    }
    if (message.type === 'caption') {
      if (message.ahead) {
        addAheadCaption(message);
        return;
      }
      if (pausedQueue) pausedQueue.push({ ...message });
      else addCaption(message);
      return;
    }
    if (message.type === 'live') {
      renderLive(message);
      return;
    }
    if (message.type === 'caption-translation') {
      const stored = aheadCaptions.find((caption) => caption.id === message.id);
      if (stored) stored.translation = message.translation;
      setTranslation(message);
    }
  }

  return handle;
}
