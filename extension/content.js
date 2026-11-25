(() => {
  if (window.__lingualensLoaded) return;
  window.__lingualensLoaded = true;
  const documentId = crypto.randomUUID();

  const pending = [];
  let handle = null;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'content') return false;

    if (message.type === 'ping') {
      sendResponse({ ok: true, documentId });
      return false;
    }

    if (handle) handle(message);
    else pending.push(message);
    return false;
  });

  // Content scripts cannot be modules; load the overlay module and queue messages until it is ready.
  import(chrome.runtime.getURL('content/overlay.js')).then(({ createOverlay }) => {
    handle = createOverlay();
    pending.splice(0).forEach((message) => handle(message));
  });
})();
