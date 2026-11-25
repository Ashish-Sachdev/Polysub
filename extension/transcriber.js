import { pipeline, Tensor } from './ml-env.js';
import { whisperModelId, backendConfig, maxNewTokens, resolveModelSize } from './models.js';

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
  const progress_callback = (info) => {
    if (info.status === 'progress_total') onProgress(info.progress);
  };

  const adapter = await getGpuAdapter();
  let config = backendConfig(Boolean(adapter));
  let size = resolveModelSize(modelSize, config.device);
  let modelId = whisperModelId(size);
  let asr;
  try {
    asr = await pipeline('automatic-speech-recognition', modelId, { ...config, progress_callback });
    await warmUp(asr);
  } catch (error) {
    if (config.device !== 'webgpu') throw error;
    console.warn('[LinguaLens] WebGPU failed, falling back to wasm', error);
    config = backendConfig(false);
    size = resolveModelSize(modelSize, 'wasm');
    modelId = whisperModelId(size);
    asr = await pipeline('automatic-speech-recognition', modelId, { ...config, progress_callback });
    await warmUp(asr);
  }

  return {
    modelId,
    modelSize: size,
    device: config.device,
    adapterLabel: config.device === 'webgpu' && adapter ? [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(' ') : '',
    async transcribeTimestamped(samples, whisperLanguage) {
      const output = await asr(samples, { language: whisperLanguage, task: 'transcribe', return_timestamps: true, max_new_tokens: maxNewTokens(samples.length) + 8 });
      return {
        text: output.text ?? '',
        chunks: Array.isArray(output.chunks) && output.chunks.length > 0 ? output.chunks : [{ text: output.text ?? '', timestamp: [0, null] }]
      };
    },
    // transformers.js forces English when no language is given; read Whisper's language token directly instead.
    async detectLanguage(samples) {
      const { input_features } = await asr.processor(samples);
      const gc = asr.model.generation_config;
      const out = await asr.model.generate({
        inputs: input_features,
        decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(gc.decoder_start_token_id)]), [1, 1]),
        max_new_tokens: 1,
        return_dict_in_generate: true
      });
      const sequence = out.sequences ?? out;
      const token = Number(sequence.data[sequence.data.length - 1]);
      const entry = Object.entries(gc.lang_to_id).find(([, id]) => id === token);
      return entry ? entry[0].slice(2, -2) : null;
    }
  };
}
