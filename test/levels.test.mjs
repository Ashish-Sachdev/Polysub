import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRms } from '../extension/audio/levels.js';

test('empty input is 0', () => {
  assert.equal(computeRms(new Float32Array(0)), 0);
  assert.equal(computeRms(undefined), 0);
});

test('silence is 0', () => {
  assert.equal(computeRms(new Float32Array(1600)), 0);
});

test('square wave', () => {
  assert.equal(computeRms(Float32Array.from([0.5, -0.5, 0.5, -0.5])), 0.5);
});

test('full-scale sine is 1/sqrt(2)', () => {
  const samples = new Float32Array(1600);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin((2 * Math.PI * 10 * i) / 1600);
  const result = computeRms(samples);
  assert.ok(Math.abs(result - Math.SQRT1_2) < 1e-3);
});
