import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseInit, parseFragment, isInitSegment } from '../extension/ahead/fmp4.js';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const read = (name) => new Uint8Array(readFileSync(fixtures + name));

test('audio-only init has a sound track with a 16 kHz timescale', () => {
  const track = parseInit(read('hls-audio/init.mp4'));
  assert.ok(track);
  assert.equal(track.timescale, 16000);
  assert.ok(Number.isInteger(track.audioTrackId));
  assert.ok(track.audioTrackId > 0);
  assert.deepEqual(track, { audioTrackId: track.audioTrackId, timescale: 16000 });
});

test('audio-only fragments report their decode times', () => {
  const init = read('hls-audio/init.mp4');
  const { audioTrackId } = parseInit(init);
  const expected = [0, 4.032, 8, 12.032, 16, 20.032];
  for (let i = 0; i < 6; i++) {
    const info = parseFragment(read(`hls-audio/seg${i}.m4s`), audioTrackId);
    assert.ok(info, `seg${i}`);
    assert.ok(Math.abs(info.baseMediaDecodeTime / 16000 - expected[i]) < 1e-6, `seg${i}`);
  }
});

test('muxed init selects the audio track, not the video track', () => {
  const init = read('hls/init.mp4');
  const track = parseInit(init);
  assert.ok(track);
  assert.notEqual(track.timescale, 12800);
  assert.notEqual(track.audioTrackId, 1);
});

test('muxed fragments report audio decode times', () => {
  const init = read('hls/init.mp4');
  const track = parseInit(init);
  for (let i = 0; i < 6; i++) {
    const info = parseFragment(read(`hls/index${i}.m4s`), track.audioTrackId);
    assert.ok(info, `index${i}`);
    const start = info.baseMediaDecodeTime / track.timescale;
    assert.ok(Math.abs(start - i * 4) < 0.1, `index${i} start ${start}`);
  }
});

test('only segments with a moov box are init segments', () => {
  assert.equal(isInitSegment(read('hls-audio/init.mp4')), true);
  assert.equal(isInitSegment(read('hls-audio/seg0.m4s')), false);
});

test('parseInit of a fragment returns null', () => {
  assert.equal(parseInit(read('hls-audio/seg0.m4s')), null);
});
