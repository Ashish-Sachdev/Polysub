import test from 'node:test';
import assert from 'node:assert/strict';
import { base64ToFloat, floatToBase64 } from '../extension/ahead/pcm.js';

const TOLERANCE = 1 / 16384;

test('float samples round-trip through base64', () => {
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1]);
  const back = base64ToFloat(floatToBase64(samples));
  assert.equal(back.length, samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    assert.ok(Math.abs(back[i] - samples[i]) <= TOLERANCE, `${samples[i]} -> ${back[i]}`);
  }
});

test('16000 samples keep their length', () => {
  const samples = new Float32Array(16000);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 20) * 0.8;
  assert.equal(base64ToFloat(floatToBase64(samples)).length, 16000);
});
