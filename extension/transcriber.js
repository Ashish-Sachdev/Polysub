import { pipeline, env } from './lib/transformers.min.js';
import { whisperModelId, backendConfig } from './models.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = false;
// A string prefix, not an object: the object form loads the runtime from a blob: URL, which the extension CSP blocks.
env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('lib/');

async function hasWebGPU() {
  if (!navigator.gpu) return false;
  try {
    return Boolean(await navigator.gpu.requestAdapter());
  } catch {
    return false;
  }
}

export async function createTranscriber({ modelSize, onProgress }) {
  const modelId = whisperModelId(modelSize);
  const progress_callback = (info) => {
    if (info.status === 'progress_total') onProgress(info.progress);
  };

  let config = backendConfig(await hasWebGPU());
  let asr;
  try {
    asr = await pipeline('automatic-speech-recognition', modelId, { ...config, progress_callback });
  } catch (error) {
    if (config.device !== 'webgpu') throw error;
    console.warn('[LinguaLens] WebGPU failed, falling back to wasm', error);
    config = backendConfig(false);
    asr = await pipeline('automatic-speech-recognition', modelId, { ...config, progress_callback });
  }

  return {
    modelId,
    device: config.device,
    async transcribe(samples, whisperLanguage) {
      const output = await asr(samples, { language: whisperLanguage, task: 'transcribe' });
      return output.text;
    }
  };
}
