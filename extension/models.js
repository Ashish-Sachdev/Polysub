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

export function backendConfig(hasWebGPU) {
  return hasWebGPU
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }
    : { device: 'wasm', dtype: 'q8' };
}
