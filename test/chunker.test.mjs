import test from 'node:test';
import assert from 'node:assert/strict';
import { SpeechChunker } from '../extension/audio/chunker.js';

const FRAME = 1600;
const speech = () => new Float32Array(FRAME).fill(0.1);
const silence = () => new Float32Array(FRAME);
const level = (v) => new Float32Array(FRAME).fill(v);

function feed(chunker, frames) {
  const results = [];
  for (const frame of frames) {
    const chunk = chunker.push(frame);
    if (chunk) results.push(chunk);
  }
  return results;
}

test('long utterance flushes after 400 ms of silence', () => {
  const chunker = new SpeechChunker();
  const speechFrames = Array.from({ length: 20 }, speech);
  assert.equal(feed(chunker, speechFrames).length, 0);

  let chunk = null;
  for (let i = 0; i < 4; i += 1) {
    chunk = chunker.push(silence());
    if (i < 3) assert.equal(chunk, null);
  }
  assert.ok(chunk);
  assert.equal(Math.round(chunk.speechMs), 2000);
  assert.equal(chunk.startSample, 0);
  assert.equal(chunk.endSample, 20 * FRAME);
  assert.equal(chunk.samples.length, 24 * FRAME);
});

test('pre-roll keeps 200 ms before speech', () => {
  const chunker = new SpeechChunker();
  const frames = [
    ...Array.from({ length: 5 }, silence),
    ...Array.from({ length: 20 }, speech),
    ...Array.from({ length: 4 }, silence)
  ];
  const chunks = feed(chunker, frames);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].startSample, 3 * FRAME);
  assert.equal(chunks[0].samples.length, 26 * FRAME);
});

test('continuous speech flushes at 6 s', () => {
  const chunker = new SpeechChunker();
  let chunk = null;
  for (let i = 0; i < 60; i += 1) {
    chunk = chunker.push(speech());
    if (i < 59) assert.equal(chunk, null);
  }
  assert.ok(chunk);
  assert.equal(chunk.samples.length, 60 * FRAME);
});

test('short utterance flushes after 800 ms of silence', () => {
  const chunker = new SpeechChunker();
  const chunks = feed(chunker, Array.from({ length: 5 }, speech));
  assert.equal(chunks.length, 0);

  let chunk = null;
  for (let i = 0; i < 8; i += 1) {
    chunk = chunker.push(silence());
    if (i < 7) assert.equal(chunk, null);
  }
  assert.ok(chunk);
  assert.equal(Math.round(chunk.speechMs), 500);
});

test('blips are discarded', () => {
  const chunker = new SpeechChunker();
  const frames = [
    ...Array.from({ length: 2 }, speech),
    ...Array.from({ length: 8 }, silence)
  ];
  assert.deepEqual(feed(chunker, frames), []);
});

test('mostly silent max-length chunk is discarded', () => {
  const chunker = new SpeechChunker();
  const frames = [];
  for (let i = 0; i < 10; i += 1) {
    frames.push(speech());
    for (let j = 0; j < 9; j += 1) frames.push(silence());
  }
  assert.deepEqual(feed(chunker, frames), []);
});

test('flush returns pending speech once', () => {
  const chunker = new SpeechChunker();
  const chunks = feed(chunker, Array.from({ length: 10 }, speech));
  assert.equal(chunks.length, 0);
  const chunk = chunker.flush();
  assert.ok(chunk);
  assert.equal(Math.round(chunk.speechMs), 1000);
  assert.equal(chunker.flush(), null);
});

test('sample positions continue across chunks', () => {
  const chunker = new SpeechChunker();
  const first = feed(chunker, [
    ...Array.from({ length: 20 }, speech),
    ...Array.from({ length: 4 }, silence)
  ]);
  assert.equal(first.length, 1);

  const second = feed(chunker, [
    ...Array.from({ length: 20 }, speech),
    ...Array.from({ length: 4 }, silence)
  ]);
  assert.equal(second.length, 1);
  assert.equal(second[0].startSample, 24 * FRAME);
});

test('pauses over a music bed are found', () => {
  const chunker = new SpeechChunker();
  for (let i = 0; i < 15; i += 1) assert.equal(chunker.push(level(0.12)), null);

  let chunk = null;
  for (let i = 0; i < 4; i += 1) {
    chunk = chunker.push(level(0.05));
    if (i < 3) assert.equal(chunk, null);
  }
  assert.ok(chunk);
  assert.equal(chunk.endSample, 15 * FRAME);
  assert.equal(Math.round(chunk.speechMs), 1500);
});

test('dips only count after 1 s of speech', () => {
  const chunker = new SpeechChunker();
  for (let i = 0; i < 5; i += 1) assert.equal(chunker.push(level(0.12)), null);
  for (let i = 0; i < 10; i += 1) assert.equal(chunker.push(level(0.05)), null);
});

test('length cap cuts at the quietest frame and carries the rest', () => {
  const chunker = new SpeechChunker();
  let chunk = null;
  for (let i = 0; i < 60; i += 1) {
    chunk = chunker.push(i === 55 ? level(0.03) : level(0.1));
    if (i < 59) assert.equal(chunk, null);
  }
  assert.ok(chunk);
  assert.equal(chunk.samples.length, 56 * FRAME);

  for (let i = 0; i < 10; i += 1) assert.equal(chunker.push(level(0.1)), null);
  const rest = chunker.flush();
  assert.ok(rest);
  assert.equal(rest.startSample, 56 * FRAME);
  assert.equal(rest.samples.length, 14 * FRAME);
});
