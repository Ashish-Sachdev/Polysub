import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTarget, overlayPosition, avoidRect } from '../extension/content/layout.js';

test('picks the largest visible video', () => {
  const rect = pickTarget([
    { kind: 'video', rect: { left: 0, top: 0, width: 320, height: 180 }, visible: true },
    { kind: 'video', rect: { left: 0, top: 0, width: 1280, height: 720 }, visible: false },
    { kind: 'video', rect: { left: 10, top: 20, width: 800, height: 450 }, visible: true },
    { kind: 'iframe', rect: { left: 0, top: 0, width: 1000, height: 600 }, visible: true }
  ]);
  assert.deepEqual(rect, { left: 10, top: 20, width: 800, height: 450 });
});

test('falls back to a large iframe', () => {
  const rect = pickTarget([
    { kind: 'iframe', rect: { left: 0, top: 0, width: 100, height: 100 }, visible: true },
    { kind: 'iframe', rect: { left: 0, top: 0, width: 640, height: 360 }, visible: true }
  ]);
  assert.deepEqual(rect, { left: 0, top: 0, width: 640, height: 360 });
});

test('returns null without targets', () => {
  assert.equal(pickTarget([]), null);
});

test('positions at the bottom center of the video', () => {
  assert.deepEqual(overlayPosition({ left: 100, top: 50, width: 800, height: 450 }, { width: 1000, height: 800 }), {
    left: 500,
    bottom: 336,
    maxWidth: 720
  });
});

test('clamps a video that extends below the viewport', () => {
  assert.deepEqual(overlayPosition({ left: 0, top: 600, width: 800, height: 450 }, { width: 1000, height: 800 }), {
    left: 400,
    bottom: 36,
    maxWidth: 720
  });
});

test('falls back to the viewport bottom', () => {
  assert.deepEqual(overlayPosition(null, { width: 1000, height: 800 }), { left: 500, bottom: 64, maxWidth: 900 });
});

test('stacks above native captions', () => {
  assert.deepEqual(
    avoidRect({ left: 500, bottom: 64, maxWidth: 900 }, { top: 600, height: 80 }, { width: 1000, height: 800 }),
    { left: 500, bottom: 208, maxWidth: 900 }
  );
});

test('keeps the position without native captions', () => {
  const pos = { left: 500, bottom: 64, maxWidth: 900 };
  assert.equal(avoidRect(pos, null, { width: 1000, height: 800 }), pos);
});

test('keeps a position already above native captions', () => {
  assert.equal(
    avoidRect({ left: 500, bottom: 300, maxWidth: 900 }, { top: 700, height: 40 }, { width: 1000, height: 800 }).bottom,
    300
  );
});
