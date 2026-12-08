// Runs in the page's own JS world: copies the media segments the site's player appends, so LinguaLens can transcribe audio before it plays. Nothing is stored or sent off the device.

(() => {
  if (window.__lingualensHook) return;
  window.__lingualensHook = true;
  try {
    let nextBufferId = 1;
    const meta = new WeakMap();
    const inits = new Map();
    const fragments = [];
    let cachedBytes = 0;
    const CACHE_LIMIT = 40 * 1024 * 1024;
    let armed = false;

    for (const ctor of [window.MediaSource, window.ManagedMediaSource]) {
      if (!ctor?.prototype?.addSourceBuffer) continue;
      const original = ctor.prototype.addSourceBuffer;
      ctor.prototype.addSourceBuffer = function (mime) {
        const buffer = original.call(this, mime);
        meta.set(buffer, { id: nextBufferId++, mime: String(mime) });
        return buffer;
      };
    }

    const appendBuffer = window.SourceBuffer?.prototype?.appendBuffer;
    if (appendBuffer) {
      window.SourceBuffer.prototype.appendBuffer = function (data) {
        try {
          const info = meta.get(this);
          if (info) {
            let copy;
            if (ArrayBuffer.isView(data)) copy = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            else copy = new Uint8Array(data.slice(0));
            remember({ id: info.id, mime: info.mime, timestampOffset: this.timestampOffset, bytes: copy });
          }
        } catch {}
        return appendBuffer.call(this, data);
      };
    }

    function isInit(bytes) {
      if (bytes.length < 8) return false;
      const type = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
      return type === 'ftyp' || type === 'moov';
    }

    function remember(entry) {
      if (isInit(entry.bytes)) {
        inits.set(entry.id, entry);
      } else {
        fragments.push(entry);
        cachedBytes += entry.bytes.length;
        while (cachedBytes > CACHE_LIMIT && fragments.length) cachedBytes -= fragments.shift().bytes.length;
      }
      if (armed) post(entry, isInit(entry.bytes));
    }

    function post(entry, init) {
      window.postMessage({ lingualens: 'append', id: entry.id, mime: entry.mime, timestampOffset: entry.timestampOffset, isInit: init, bytes: entry.bytes }, '*');
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data || event.data.lingualens !== 'arm') return;
      armed = true;
      for (const entry of inits.values()) post(entry, true);
      for (const entry of fragments) post(entry, false);
    });

    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.lingualens !== 'disarm') return;
      armed = false;
    });
  } catch {}
})();
