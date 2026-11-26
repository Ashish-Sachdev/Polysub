import test from 'node:test';
import assert from 'node:assert/strict';
import { keepAfterFlush, overflowCut } from '../extension/audio/buffer.js';

test('keepAfterFlush drops only audio the flushed pass already saw', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({ start: i * 1600, frame: new Float32Array(1600) }));
  const result = keepAfterFlush(entries, 32000);
  assert.equal(result.length, 12);
  assert.equal(result[0].start, 18 * 1600);
});

test('keepAfterFlush handles an empty buffer', () => {
  assert.deepEqual(keepAfterFlush([], 32000), []);
});

test('overflowCut keeps only the newest audio', () => {
  const entries = Array.from({ length: 200 }, (_, i) => ({ start: i * 1600, frame: new Float32Array(1600) }));
  assert.deepEqual(overflowCut(entries, 16), entries.slice(180));
  assert.equal(overflowCut(entries.slice(0, 100), 16), null);
});
