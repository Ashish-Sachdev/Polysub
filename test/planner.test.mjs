import test from 'node:test';
import assert from 'node:assert/strict';
import { keepSegments, mergeRanges, nextWindow, splitLine } from '../extension/ahead/planner.js';

test('mergeRanges sorts and merges touching ranges', () => {
  assert.deepEqual(
    mergeRanges([
      { start: 4, end: 8 },
      { start: 0, end: 4.02 },
      { start: 10, end: 12 }
    ]),
    [
      { start: 0, end: 8 },
      { start: 10, end: 12 }
    ]
  );
});

test('nextWindow takes a full window from the start', () => {
  assert.deepEqual(nextWindow({ available: [{ start: 0, end: 40 }], done: [], playback: 0 }), {
    start: 0,
    end: 28,
    moreAudioAfter: true
  });
});

test('nextWindow skips parts already done', () => {
  assert.deepEqual(nextWindow({ available: [{ start: 0, end: 40 }], done: [{ start: 0, end: 20 }], playback: 2 }), {
    start: 20,
    end: 38,
    moreAudioAfter: true
  });
});

test('nextWindow waits for more audio near the edge', () => {
  assert.equal(nextWindow({ available: [{ start: 0, end: 10 }], done: [{ start: 0, end: 6 }], playback: 0 }), null);
});

test('nextWindow is urgent near playback', () => {
  assert.deepEqual(nextWindow({ available: [{ start: 0, end: 10 }], done: [{ start: 0, end: 6 }], playback: 4 }), {
    start: 6,
    end: 10,
    moreAudioAfter: false
  });
});

test('nextWindow ignores audio beyond the horizon', () => {
  assert.equal(nextWindow({ available: [{ start: 200, end: 230 }], done: [], playback: 0 }), null);
});

test('keepSegments trims the growing edge', () => {
  const chunks = [{ timestamp: [0, 5] }, { timestamp: [5, 27.5] }, { timestamp: [27.5, null] }];
  const result = keepSegments(chunks, 28, true);
  assert.equal(result.kept.length, 1);
  assert.equal(result.coveredUntil, 5);
});

test('keepSegments keeps everything up to the end', () => {
  const chunks = [{ timestamp: [0, 5] }, { timestamp: [5, 27.5] }, { timestamp: [27.5, null] }];
  const result = keepSegments(chunks, 28, false);
  assert.equal(result.kept.length, 2);
  assert.equal(result.coveredUntil, 27.5);
});

test('keepSegments marks an empty window done', () => {
  assert.deepEqual(keepSegments([], 10, true), { kept: [], coveredUntil: 10 });
});

test('splitLine breaks long text into timed lines', () => {
  const text = 'a'.repeat(40) + ' ' + 'b'.repeat(40) + ' ' + 'c'.repeat(40);
  const lines = splitLine({ start: 10, end: 20, text }, 84);
  assert.equal(lines.length, 2);
  assert.ok(lines[0].end <= lines[1].start);
  assert.equal(lines[0].start, 10);
  assert.equal(lines[1].end, 20);
});
