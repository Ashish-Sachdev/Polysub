import test from 'node:test';
import assert from 'node:assert/strict';
import { nextJob } from '../extension/audio/scheduler.js';

test('word beats a pass', () => {
  assert.equal(nextJob({ words: 1, passDue: true, captions: 1, lastJob: 'pass' }), 'word');
});

test('after a pass, one caption', () => {
  assert.equal(nextJob({ words: 0, passDue: true, captions: 2, lastJob: 'pass' }), 'caption');
});

test('never caption after caption while a pass is due', () => {
  assert.equal(nextJob({ words: 0, passDue: true, captions: 2, lastJob: 'caption' }), 'pass');
});

test('captions drain when no pass is due', () => {
  assert.equal(nextJob({ words: 0, passDue: false, captions: 2, lastJob: 'caption' }), 'caption');
});

test('pass when due and nothing else', () => {
  assert.equal(nextJob({ words: 0, passDue: true, captions: 0, lastJob: 'word' }), 'pass');
});

test('idle', () => {
  assert.equal(nextJob({ words: 0, passDue: false, captions: 0, lastJob: null }), null);
});

test('detect runs before a pass', () => {
  assert.equal(nextJob({ words: 0, detect: true, passDue: true, captions: 1, lastJob: 'pass' }), 'detect');
});

test('word lookup beats detect', () => {
  assert.equal(nextJob({ words: 1, detect: true, passDue: true, captions: 0, lastJob: null }), 'word');
});
