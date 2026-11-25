import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameClassifier } from '../extension/audio/classifier.js';

const level = (v) => new Float32Array(1600).fill(v);

test('speech and silence', () => {
  const classifier = new FrameClassifier();
  for (let i = 0; i < 3; i += 1) assert.equal(classifier.push(level(0.1)).speech, true);
  const frame = classifier.push(level(0));
  assert.equal(frame.speech, false);
  assert.equal(frame.trailingSilenceMs, 100);
});

test('pauses over a music bed are dips', () => {
  const classifier = new FrameClassifier();
  for (let i = 0; i < 15; i += 1) assert.equal(classifier.push(level(0.12)).speech, true);
  assert.equal(classifier.push(level(0.05)).speech, false);
});

test('dips only count after 1 s of speech', () => {
  const classifier = new FrameClassifier();
  for (let i = 0; i < 5; i += 1) classifier.push(level(0.12));
  assert.equal(classifier.push(level(0.05)).speech, true);
});

test('trailing silence accumulates and resets the utterance after 2 s', () => {
  const classifier = new FrameClassifier();
  for (let i = 0; i < 15; i += 1) classifier.push(level(0.12));
  let frame;
  for (let i = 0; i < 20; i += 1) frame = classifier.push(level(0));
  assert.equal(Math.round(frame.trailingSilenceMs), 2000);
  for (let i = 0; i < 5; i += 1) classifier.push(level(0.12));
  assert.equal(classifier.push(level(0.05)).speech, true);
});
