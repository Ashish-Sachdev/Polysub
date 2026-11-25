import { tokenize } from './tokenize.js';
import { pickTarget, overlayPosition } from './layout.js';

export function createOverlay() {
  let host = null;
  let shadow = null;
  let rootEl = null;
  let statusEl = null;
  let captionsEl = null;
  let debugEl = null;
  let levelEl = null;
  let settings = { showTranslation: true, fontSize: 28, debug: false };
  let repositionTimer = null;
  let statusTimer = null;
  const CAPTION_TTL_MS = 7000;
  const MAX_CAPTIONS = 2;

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
    const pos = overlayPosition(rect, { width: window.innerWidth, height: window.innerHeight });
    rootEl.style.left = `${pos.left}px`;
    rootEl.style.bottom = `${pos.bottom}px`;
    rootEl.style.maxWidth = `${pos.maxWidth}px`;
  }

  function applySettings() {
    if (!rootEl) return;
    rootEl.style.setProperty('--ll-font', `${settings.fontSize}px`);
    rootEl.classList.toggle('ll-hide-translation', !settings.showTranslation);
    debugEl.hidden = !settings.debug;
  }

  function ensureOverlay() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'lingualens-root';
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
    mountPoint().append(host);
    applySettings();
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    document.addEventListener('fullscreenchange', reposition);
    repositionTimer = setInterval(reposition, 1000);
  }

  function removeOverlay() {
    if (!host) return;
    clearInterval(repositionTimer);
    clearTimeout(statusTimer);
    window.removeEventListener('resize', reposition);
    window.removeEventListener('scroll', reposition, true);
    document.removeEventListener('fullscreenchange', reposition);
    host.remove();
    host = null;
    shadow = null;
    rootEl = null;
    statusEl = null;
    captionsEl = null;
    debugEl = null;
    levelEl = null;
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

  function addCaption(message) {
    ensureOverlay();
    statusEl.hidden = true;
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
    captionsEl.append(caption);
    while (captionsEl.children.length > MAX_CAPTIONS) captionsEl.firstElementChild.remove();
    [...captionsEl.children].forEach((el, index, all) => el.classList.toggle('ll-old', index < all.length - 1));
    setTimeout(() => caption.remove(), CAPTION_TTL_MS);
  }

  function setTranslation(message) {
    if (!captionsEl) return;
    const caption = captionsEl.querySelector(`.ll-caption[data-id="${message.id}"]`);
    if (caption) caption.querySelector('.ll-translation').textContent = message.translation;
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
        showStatus(`LinguaLens: ${message.message}`);
      } else if (message.state === 'translation-error') {
        console.warn('[LinguaLens] translation failed', message.message);
      }
      return;
    }
    if (message.type === 'caption') {
      addCaption(message);
      return;
    }
    if (message.type === 'caption-translation') {
      setTranslation(message);
    }
  }

  return handle;
}
