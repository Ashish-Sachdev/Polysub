(() => {
  if (window.__lingualensLoaded) return;
  window.__lingualensLoaded = true;

  let host = null;
  let statusEl = null;
  let levelEl = null;
  let fillEl = null;
  let captionEl = null;

  function ensureOverlay() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'lingualens-root';
    host.style.cssText = 'all: initial;';
    const shadow = host.attachShadow({ mode: 'open' });
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('content.css');
    shadow.append(link);
    const panel = document.createElement('div');
    panel.className = 'debug-panel';
    statusEl = document.createElement('span');
    statusEl.className = 'status';
    statusEl.textContent = 'LinguaLens · listening';
    levelEl = document.createElement('span');
    levelEl.className = 'level';
    levelEl.textContent = 'RMS 0.000';
    const bar = document.createElement('div');
    bar.className = 'bar';
    fillEl = document.createElement('div');
    fillEl.className = 'bar-fill';
    bar.append(fillEl);
    captionEl = document.createElement('span');
    captionEl.className = 'caption';
    panel.append(statusEl, levelEl, bar, captionEl);
    shadow.append(panel);
    document.documentElement.append(host);
  }

  function removeOverlay() {
    if (host) host.remove();
    host = null;
    statusEl = null;
    levelEl = null;
    fillEl = null;
    captionEl = null;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'content') return false;

    if (message.type === 'ping') {
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'levels') {
      ensureOverlay();
      levelEl.textContent = `RMS ${message.rms.toFixed(3)}`;
      fillEl.style.width = `${Math.min(100, message.rms * 400)}%`;
      return false;
    }

    if (message.type === 'status') {
      if (message.state === 'stopped' || message.state === 'ended') {
        removeOverlay();
        return false;
      }
      ensureOverlay();
      if (message.state === 'error') statusEl.textContent = `Error: ${message.message}`;
      else if (message.state === 'loading-model') statusEl.textContent = `Downloading model… ${message.progress}%`;
      else if (message.state === 'model-ready') statusEl.textContent = `LinguaLens · listening (${message.device})`;
      else statusEl.textContent = 'LinguaLens · listening';
      return false;
    }

    if (message.type === 'caption') {
      ensureOverlay();
      captionEl.textContent = message.text;
      return false;
    }

    return false;
  });
})();
