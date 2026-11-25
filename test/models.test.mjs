import test from 'node:test';
import assert from 'node:assert/strict';
import { whisperModelId, backendConfig } from '../extension/models.js';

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
