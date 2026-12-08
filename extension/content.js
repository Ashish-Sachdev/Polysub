(() => {
  if (window.__lingualensLoaded) return;
  window.__lingualensLoaded = true;
  const documentId = crypto.randomUUID();

  const pending = [];
  let handle = null;
  let capturePromise = null;
  let aheadActive = false;
  let aheadVideo = null;
  let aheadInterval = null;
  const AHEAD_EVENTS = ['timeupdate', 'seeked', 'play', 'pause'];

  function currentVideo() {
    let best = null;
    let area = -1;
    for (const video of document.querySelectorAll('video')) {
      const rect = video.getBoundingClientRect();
      const size = rect.width * rect.height;
      if (size > area) {
        area = size;
        best = video;
      }
    }
    return best;
  }

  function reportPosition() {
    const video = currentVideo();
    if (!video) return;
    chrome.runtime
      .sendMessage({
        target: 'background',
        type: 'ahead-position',
        time: video.currentTime,
        paused: video.paused
      })
      .catch(() => {});
  }

  function watchVideo() {
    const video = currentVideo();
    if (video === aheadVideo) return;
    if (aheadVideo) for (const type of AHEAD_EVENTS) aheadVideo.removeEventListener(type, reportPosition);
    aheadVideo = video;
    if (aheadVideo) for (const type of AHEAD_EVENTS) aheadVideo.addEventListener(type, reportPosition);
  }

  function startAheadPosition() {
    watchVideo();
    reportPosition();
    clearInterval(aheadInterval);
    aheadInterval = setInterval(() => {
      watchVideo();
      reportPosition();
    }, 1000);
  }

  function stopAheadPosition() {
    clearInterval(aheadInterval);
    aheadInterval = null;
    if (aheadVideo) for (const type of AHEAD_EVENTS) aheadVideo.removeEventListener(type, reportPosition);
    aheadVideo = null;
  }

  function capture() {
    if (!capturePromise) {
      capturePromise = Promise.all([
        import(chrome.runtime.getURL('ahead/capture.js')),
        import(chrome.runtime.getURL('ahead/pcm.js'))
      ]).then(([{ createAheadCapture }, { floatToBase64 }]) =>
        createAheadCapture({
          onChunk: (chunk) => {
            chrome.runtime
              .sendMessage({
                target: 'background',
                type: 'ahead-audio',
                mediaStart: chunk.mediaStart,
                duration: chunk.samples.length / chunk.sampleRate,
                playbackTime: currentVideo()?.currentTime ?? null,
                frameUrl: location.href,
                pcm: floatToBase64(chunk.samples)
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
    if (window !== window.top && !aheadActive && !String(message.type).startsWith('ahead-')) return false;

    if (message.type === 'ping') {
      sendResponse({ ok: true, documentId });
      return false;
    }

    if (message.type === 'ahead-arm') {
      capture().then((ahead) => ahead.arm());
      return false;
    }

    if (message.type === 'ahead-activate') {
      aheadActive = true;
      startAheadPosition();
      return false;
    }

    if (message.type === 'ahead-disarm') {
      aheadActive = false;
      stopAheadPosition();
      capture().then((ahead) => ahead.disarm());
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
