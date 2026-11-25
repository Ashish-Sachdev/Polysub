import { pipeline } from './ml-env.js';
import { whisperModelId, backendConfig, maxNewTokens } from './models.js';

async function getGpuAdapter() {
  if (!navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    // A software adapter (SwiftShader) is slower than wasm, so treat it as no WebGPU.
    if (!adapter || adapter.info?.isFallbackAdapter === true || adapter.info?.architecture === 'swiftshader') return null;
    return adapter;
  } catch {
    return null;
  }
}

// WebGPU compiles shaders on the first run; pay that during load, not on the first subtitle.
async function warmUp(asr) {
  await asr(new Float32Array(16000), { language: 'english', task: 'transcribe', max_new_tokens: 4 });
}

export async function createTranscriber({ modelSize, onProgress }) {
  const modelId = whisperModelId(modelSize);
  const progress_callback = (info) => {
    if (info.status === 'progress_total') onProgress(info.progress);
  };

  const adapter = await getGpuAdapter();
  let config = backendConfig(Boolean(adapter));
  let asr;
  try {
    asr = await pipeline('automatic-speech-recognition', modelId, { ...config, progress_callback });
    await warmUp(asr);
  } catch (error) {
    if (config.device !== 'webgpu') throw error;
    console.warn('[LinguaLens] WebGPU failed, falling back to wasm', error);
    config = backendConfig(false);
    asr = await pipeline('automatic-speech-recognition', modelId, { ...config, progress_callback });
    await warmUp(asr);
  }

  return {
    modelId,
    device: config.device,
    adapterLabel: config.device === 'webgpu' && adapter ? [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(' ') : '',
    async transcribe(samples, whisperLanguage) {
      const output = await asr(samples, { language: whisperLanguage, task: 'transcribe', max_new_tokens: maxNewTokens(samples.length) });
      return output.text;
    }
  };
}
