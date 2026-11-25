import test from 'node:test';
import assert from 'node:assert/strict';
import { whisperModelId, backendConfig, maxNewTokens, resolveModelSize } from '../extension/models.js';

test('maps model sizes to Hugging Face ids', () => {
  assert.equal(whisperModelId('base'), 'onnx-community/whisper-base');
  assert.throws(() => whisperModelId('huge'), /Unknown model size: huge/);
});

test('picks a backend config per device', () => {
  assert.deepEqual(backendConfig(true), {
    device: 'webgpu',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }
  });
  assert.deepEqual(backendConfig(false), { device: 'wasm', dtype: 'q8' });
});

test('caps output tokens by audio length', () => {
  assert.equal(maxNewTokens(160000), 96);
  assert.equal(maxNewTokens(16000 * 100), 440);
});

test('auto model size follows the device', () => {
  assert.equal(resolveModelSize('auto', 'webgpu'), 'base');
  assert.equal(resolveModelSize('auto', 'wasm'), 'tiny');
  assert.equal(resolveModelSize('small', 'wasm'), 'small');
});
