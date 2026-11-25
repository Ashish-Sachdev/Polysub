export const WHISPER_MODELS = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small'
};

export function whisperModelId(size) {
  const model = WHISPER_MODELS[size];
  if (!model) throw new Error(`Unknown model size: ${size}`);
  return model;
}

// On CPU only tiny keeps up with live speech; on a GPU base is fast enough and more accurate.
export function resolveModelSize(size, device) {
  return size === 'auto' ? (device === 'webgpu' ? 'base' : 'tiny') : size;
}

export function backendConfig(hasWebGPU) {
  return hasWebGPU
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }
    : { device: 'wasm', dtype: 'q8' };
}

// Speech rarely exceeds ~8 tokens/s; capping output stops Whisper's repetition loops early.
export function maxNewTokens(sampleCount, sampleRate = 16000) {
  return Math.min(440, Math.ceil((sampleCount / sampleRate) * 8) + 16);
}
