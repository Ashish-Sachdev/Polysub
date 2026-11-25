import { createTranscriber } from './transcriber.js';
import { createTranslator } from './translator.js';

let transcriber = null;
let translator = null;
let translatorKey = null;

self.onmessage = async (event) => {
  const { id, op } = event.data;
  try {
    let result;
    if (op === 'load-transcriber') {
      transcriber = await createTranscriber({
        modelSize: event.data.modelSize,
        onProgress: (progress) => self.postMessage({ type: 'progress', progress })
      });
      result = { modelId: transcriber.modelId, modelSize: transcriber.modelSize, device: transcriber.device, adapterLabel: transcriber.adapterLabel };
    } else if (op === 'transcribe') {
      result = await transcriber.transcribeTimestamped(event.data.samples, event.data.language);
    } else if (op === 'detect') {
      result = await transcriber.detectLanguage(event.data.samples);
    } else if (op === 'load-translator') {
      const key = `${event.data.from}-${event.data.to}`;
      if (translatorKey !== key) {
        translator = await createTranslator(event.data.from, event.data.to);
        translatorKey = key;
      }
      result = { modelId: translator.modelId };
    } else if (op === 'translate') {
      result = await translator.translate(event.data.text);
    } else {
      throw new Error(`Unknown op: ${op}`);
    }
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error?.message || error) });
  }
};
