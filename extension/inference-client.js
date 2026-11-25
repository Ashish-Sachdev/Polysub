// Inference runs off the offscreen main thread (blocking it drops AudioWorklet frames). Whisper and translation get separate workers so a translation never stalls a Whisper pass.
const workers = new Map();
let progressHandler = null;

function getWorker(role) {
  const existing = workers.get(role);
  if (existing) return existing;
  const entry = { worker: new Worker(new URL('./inference-worker.js', import.meta.url), { type: 'module' }), pending: new Map(), nextId: 0 };
  entry.worker.onmessage = (event) => {
    const message = event.data;
    if (message.type === 'progress') {
      if (role === 'asr') progressHandler?.(message.progress);
      return;
    }
    const pending = entry.pending.get(message.id);
    if (!pending) return;
    entry.pending.delete(message.id);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error));
  };
  const fail = (event) => {
    const error = new Error(`Inference worker failed: ${event?.message ?? 'unknown error'}`);
    for (const pending of entry.pending.values()) pending.reject(error);
    entry.pending.clear();
    workers.delete(role);
  };
  entry.worker.onerror = fail;
  entry.worker.onmessageerror = fail;
  workers.set(role, entry);
  return entry;
}

function call(role, op, payload = {}, transfer = []) {
  const entry = getWorker(role);
  entry.nextId += 1;
  const id = entry.nextId;
  return new Promise((resolve, reject) => {
    entry.pending.set(id, { resolve, reject });
    entry.worker.postMessage({ id, op, ...payload }, transfer);
  });
}

export async function createTranscriber({ modelSize, onProgress }) {
  progressHandler = onProgress;
  const info = await call('asr', 'load-transcriber', { modelSize });
  return {
    ...info,
    transcribeTimestamped: (samples, language) => call('asr', 'transcribe', { samples, language }, [samples.buffer]),
    detectLanguage: (samples) => call('asr', 'detect', { samples }, [samples.buffer])
  };
}

export async function createTranslator(from, to) {
  const info = await call('mt', 'load-translator', { from, to });
  return {
    ...info,
    translate: (text) => call('mt', 'translate', { text })
  };
}
