import test from 'node:test';
import assert from 'node:assert/strict';
import { nextWhisperJob, nextTranslateJob } from '../extension/audio/scheduler.js';

test('detect runs before a pass', () => {
  assert.equal(nextWhisperJob({ detect: true, passDue: true }), 'detect');
});

test('pass when due', () => {
  assert.equal(nextWhisperJob({ detect: false, passDue: true }), 'pass');
});

test('whisper idle', () => {
  assert.equal(nextWhisperJob({ detect: false, passDue: false }), null);
});

test('word lookup before captions', () => {
  assert.equal(nextTranslateJob({ words: 1, captions: 3 }), 'word');
});

test('caption when no words', () => {
  assert.equal(nextTranslateJob({ words: 0, captions: 3 }), 'caption');
});

test('translation idle', () => {
  assert.equal(nextTranslateJob({ words: 0, captions: 0 }), null);
});
