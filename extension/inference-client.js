// Inference runs off the offscreen main thread; blocking it there drops AudioWorklet frames.
let worker = null;
let nextId = 0;
const pending = new Map();
let progressHandler = null;

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./inference-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (event) => {
    const message = event.data;
    if (message.type === 'progress') {
      progressHandler?.(message.progress);
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.ok) entry.resolve(message.result);
    else entry.reject(new Error(message.error));
  };
  const fail = (event) => {
    const error = new Error(`Inference worker failed: ${event?.message ?? 'unknown error'}`);
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
    worker = null;
  };
  worker.onerror = fail;
  worker.onmessageerror = fail;
  return worker;
}

function call(op, payload = {}, transfer = []) {
  nextId += 1;
  const id = nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, op, ...payload }, transfer);
  });
}

export async function createTranscriber({ modelSize, onProgress }) {
  progressHandler = onProgress;
  const info = await call('load-transcriber', { modelSize });
  return {
    ...info,
    transcribeTimestamped: (samples, language) => call('transcribe', { samples, language }, [samples.buffer]),
    detectLanguage: (samples) => call('detect', { samples }, [samples.buffer])
  };
}

export async function createTranslator(from, to) {
  const info = await call('load-translator', { from, to });
  return {
    ...info,
    translate: (text) => call('translate', { text })
  };
}
