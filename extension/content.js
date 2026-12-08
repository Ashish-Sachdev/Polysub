(() => {
  if (window.__lingualensLoaded) return;
  window.__lingualensLoaded = true;
  const documentId = crypto.randomUUID();

  const pending = [];
  let handle = null;
  let capturePromise = null;

  function capture() {
    if (!capturePromise) {
      capturePromise = import(chrome.runtime.getURL('ahead/capture.js')).then(({ createAheadCapture }) =>
        createAheadCapture({
          onChunk: (chunk) => {
            chrome.runtime
              .sendMessage({
                target: 'background',
                type: 'ahead-chunk',
                mediaStart: chunk.mediaStart,
                duration: chunk.samples.length / chunk.sampleRate,
                playbackTime: document.querySelector('video')?.currentTime ?? null,
                frameUrl: location.href
              })
              .catch(() => {});
          },
          onError: () => {}
        })
      );
    }
    return capturePromise;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== 'content') return false;

    // Live mode belongs to the top frame; player iframes only take part in ahead mode.
    if (window !== window.top && !String(message.type).startsWith('ahead-')) return false;

    if (message.type === 'ping') {
      sendResponse({ ok: true, documentId });
      return false;
    }

    if (message.type === 'ahead-arm') {
      capture().then((ahead) => ahead.arm());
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
