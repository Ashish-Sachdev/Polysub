import test from 'node:test';
import assert from 'node:assert/strict';
import { normWord, alignEnd, Streamer } from '../extension/audio/streamer.js';

const seg = (text, start = 0, end = null) => ({ text, timestamp: [start, end] });
const pass = (s, text, nowMs, extra = {}) =>
  s.update({ chunks: [seg(text)], bufferStartSec: 0, bufferSec: 5, nowMs, ...extra });
const captions = (events) => events.filter((e) => e.type === 'caption');
const lastLive = (events) => events.filter((e) => e.type === 'live').at(-1);
const liveText = (e) => ({
  type: e.type,
  lineId: e.lineId,
  committedText: e.committedText,
  tentative: e.tentative
});

test('normWord folds case, punctuation and curly apostrophes', () => {
  assert.equal(normWord('Bonjour,'), 'bonjour');
  assert.equal(normWord('d’eux'), "d'eux");
  assert.equal(normWord('ÉTÉ!'), 'été');
});

test('alignEnd finds where committed text ends in a hypothesis', () => {
  assert.equal(alignEnd(['bonjour', 'le'], ['Bonjour', 'le', 'monde']), 2);
  assert.equal(alignEnd([], ['a']), 0);
  assert.equal(alignEnd(['le', 'chat', 'dort'], ['le', 'chien', 'dort', 'bien']), 3);
});

test('first pass is all tentative', () => {
  const s = new Streamer();
  const r = pass(s, 'Bonjour le monde', 0);
  assert.equal(r.trimToSec, null);
  assert.deepEqual(liveText(lastLive(r.events)), {
    type: 'live',
    lineId: 0,
    committedText: '',
    tentative: 'Bonjour le monde'
  });
});

test('two agreeing passes commit', () => {
  const s = new Streamer();
  pass(s, 'Bonjour le monde', 0);
  const live = lastLive(pass(s, 'Bonjour le monde', 1000).events);
  assert.equal(live.committedText, 'Bonjour le monde');
  assert.equal(live.tentative, '');
});

test('a changed last word stays tentative', () => {
  const s = new Streamer();
  pass(s, 'le chat dort', 0);
  const live = lastLive(pass(s, 'le chat mange', 1000).events);
  assert.equal(live.committedText, 'le chat');
  assert.equal(live.tentative, 'mange');
});

test('punctuation differences still agree', () => {
  const s = new Streamer();
  pass(s, 'Bonjour, le monde', 0);
  const live = lastLive(pass(s, 'bonjour le monde', 1000).events);
  assert.equal(live.committedText, 'bonjour le monde');
});

test('no repeated output when an hypothesis is unchanged', () => {
  const s = new Streamer();
  pass(s, 'a b c', 0);
  pass(s, 'a b c', 1000);
  const third = pass(s, 'a b c', 2000);
  assert.deepEqual(third.events, []);
});

test('sentence end closes a line', () => {
  const s = new Streamer();
  pass(s, 'Il fait beau. Nous sortons', 0);
  const second = pass(s, 'Il fait beau. Nous sortons', 1000);
  const caps = captions(second.events);
  assert.equal(caps.length, 1);
  assert.equal(caps[0].text, 'Il fait beau.');
  assert.equal(caps[0].id, 0);
  assert.deepEqual(liveText(lastLive(second.events)), {
    type: 'live',
    lineId: 1,
    committedText: 'Nous sortons',
    tentative: ''
  });
});

test('short sentences do not close a line', () => {
  const s = new Streamer();
  pass(s, 'Oui. Non. Peut-être', 0);
  const second = pass(s, 'Oui. Non. Peut-être', 1000);
  assert.equal(captions(second.events).length, 0);
  assert.equal(lastLive(second.events).committedText, 'Oui. Non. Peut-être');
});

test('long lines close before 84 characters', () => {
  const words = Array.from({ length: 20 }, (_, i) => `mot${i}`);
  const text = words.join(' ');
  const s = new Streamer();
  pass(s, text, 0);
  const second = pass(s, text, 1000);
  const caps = captions(second.events);
  assert.ok(caps.length > 0);
  for (const cap of caps) assert.ok(cap.text.length <= 84);

  let expected = '';
  let fit = 0;
  for (const word of words) {
    if (expected.length > 0 && expected.length + 1 + word.length > 84) break;
    expected = expected.length > 0 ? `${expected} ${word}` : word;
    fit += 1;
  }
  assert.equal(caps[0].text, expected);
  assert.ok(lastLive(second.events).committedText.startsWith(words[fit]));
});

test('idle line closes after 2 s, or 2 × latency if longer', () => {
  const s = new Streamer();
  pass(s, 'le chat dort', 0);
  pass(s, 'le chat dort', 1000);
  assert.deepEqual(s.tick(2999, 500), []);
  const caps = captions(s.tick(3000, 500));
  assert.equal(caps.length, 1);
  assert.equal(caps[0].type, 'caption');
  assert.equal(caps[0].text, 'le chat dort');

  const t = new Streamer();
  pass(t, 'le chat dort', 0);
  pass(t, 'le chat dort', 1000);
  assert.deepEqual(t.tick(3000, 1500), []);
  const slow = captions(t.tick(4000, 1500));
  assert.equal(slow.length, 1);
  assert.equal(slow[0].text, 'le chat dort');
});

test('flush commits everything and closes the line', () => {
  const s = new Streamer();
  pass(s, 'le chat', 0);
  const r = s.update({
    chunks: [seg('le chat dort bien')],
    bufferStartSec: 0,
    bufferSec: 5,
    nowMs: 1000,
    flush: true
  });
  const caps = captions(r.events);
  assert.equal(caps.length, 1);
  assert.equal(caps[0].text, 'le chat dort bien');
  assert.deepEqual(liveText(lastLive(r.events)), {
    type: 'live',
    lineId: 1,
    committedText: '',
    tentative: ''
  });
});

test('caption times are absolute and proportional within a segment', () => {
  const s = new Streamer();
  s.update({
    chunks: [seg('un deux trois quatre.', 2, 4)],
    bufferStartSec: 10,
    bufferSec: 6,
    nowMs: 0
  });
  const r = s.update({
    chunks: [seg('un deux trois quatre.', 2, 4)],
    bufferStartSec: 10,
    bufferSec: 6,
    nowMs: 1000
  });
  const caps = captions(r.events);
  assert.equal(caps.length, 1);
  assert.equal(caps[0].start, 12);
  assert.equal(caps[0].end, 14);
});

test('live events report when committed text ends', () => {
  const s = new Streamer();
  const chunks = [seg('un deux trois quatre', 0, null)];
  s.update({ chunks, bufferStartSec: 10, bufferSec: 4, nowMs: 0 });
  const r = s.update({ chunks, bufferStartSec: 10, bufferSec: 4, nowMs: 1000 });
  assert.equal(lastLive(r.events).committedEndSec, 14);
});

test('trims at the last fully committed segment and does not duplicate words', () => {
  const chunks1 = [seg('Bonjour tout le monde.', 0, 2), seg('Comment ça va', 2, null)];
  const s = new Streamer();
  const results = [];
  for (const nowMs of [0, 1000]) {
    results.push(
      s.update({ chunks: chunks1, bufferStartSec: 0, bufferSec: 11, nowMs })
    );
  }
  assert.equal(results[1].trimToSec, 2);
  const third = s.update({
    chunks: [seg('Comment ça va bien', 0, null)],
    bufferStartSec: 2,
    bufferSec: 9,
    nowMs: 2000
  });
  results.push(third);
  const live = lastLive(third.events);
  assert.equal(live.committedText, 'Comment ça va');
  assert.equal(live.tentative, 'bien');
  assert.equal(
    results.flatMap((r) => captions(r.events)).map((c) => c.text).join(' '),
    'Bonjour tout le monde.'
  );
});

test('forced trim at 15 s without a segment boundary', () => {
  const s = new Streamer();
  s.update({
    chunks: [seg('a b c d e f g h i j k l m n o p q r s t', 0, null)],
    bufferStartSec: 0,
    bufferSec: 15.5,
    nowMs: 0
  });
  const second = s.update({
    chunks: [seg('a b c d e f g h i j x y z', 0, null)],
    bufferStartSec: 0,
    bufferSec: 15.5,
    nowMs: 1000
  });
  assert.ok(Math.abs(second.trimToSec - (10 / 13) * 15.5) < 1e-9);
});

test('hard cap at 20 s commits all but the last two words', () => {
  const s = new Streamer();
  const r = s.update({
    chunks: [seg('a b c d e', 0, null)],
    bufferStartSec: 0,
    bufferSec: 20.5,
    nowMs: 0
  });
  const live = lastLive(r.events);
  assert.equal(live.committedText, 'a b c');
  assert.equal(live.tentative, 'd e');
  assert.ok(Math.abs(r.trimToSec - (3 / 5) * 20.5) < 1e-9);
});

test('forced trim does not re-commit overlapping words', () => {
  const s = new Streamer();
  const events = [];
  events.push(
    ...s.update({
      chunks: [seg('a b c d e f g h i j k l m n o p q r s t', 0, null)],
      bufferStartSec: 0,
      bufferSec: 15.5,
      nowMs: 0
    }).events
  );
  events.push(
    ...s.update({
      chunks: [seg('a b c d e f g h i j x y z', 0, null)],
      bufferStartSec: 0,
      bufferSec: 15.5,
      nowMs: 1000
    }).events
  );
  const third = s.update({
    chunks: [seg('i j x y z w', 0, null)],
    bufferStartSec: 11.9,
    bufferSec: 5,
    nowMs: 2000
  });
  events.push(...third.events);
  const finalLive = lastLive(third.events);
  const parts = [
    ...captions(events).map((c) => c.text),
    finalLive.committedText
  ].filter(Boolean);
  assert.equal(parts.join(' '), 'a b c d e f g h i j x y z');
  assert.equal(finalLive.tentative, 'w');
});

test('progressive reveal commits every word exactly once', () => {
  const reference =
    'Il était une fois un petit prince qui vivait sur une planète à peine plus grande que lui. Il avait besoin d’un ami.';
  const words = reference.split(' ');
  const s = new Streamer();
  const events = [];
  for (let i = 1; i <= words.length; i += 1) {
    const text = words.slice(0, i).join(' ') + (i < words.length ? ` bruit${i}` : '');
    events.push(
      ...s.update({
        chunks: [seg(text)],
        bufferStartSec: 0,
        bufferSec: 8,
        nowMs: i * 1000
      }).events
    );
  }
  events.push(
    ...s.update({
      chunks: [seg(reference)],
      bufferStartSec: 0,
      bufferSec: 8,
      nowMs: 99000,
      flush: true
    }).events
  );
  assert.equal(captions(events).map((c) => c.text).join(' '), reference);
});

test('reset closes the open line', () => {
  const s = new Streamer();
  pass(s, 'le chat dort', 0);
  pass(s, 'le chat dort', 1000);
  const events = s.reset();
  const caps = captions(events);
  assert.equal(caps.length, 1);
  assert.equal(caps[0].text, 'le chat dort');
  const live = lastLive(events);
  assert.equal(live.lineId, 1);
  assert.equal(live.committedText, '');
  assert.equal(live.tentative, '');
});

test('thresholds are configurable', () => {
  const s = new Streamer({ trimSec: 6, forcedTrimSec: 10, hardCapSec: 14 });
  const chunks = [seg('a b c d e f g h i j', 0, null)];
  s.update({ chunks, bufferStartSec: 0, bufferSec: 10.5, nowMs: 0 });
  const second = s.update({ chunks, bufferStartSec: 0, bufferSec: 10.5, nowMs: 1000 });
  assert.ok(Math.abs(second.trimToSec - 10.5) < 1e-9);
});

test('segment trim does not cut into the next segment', () => {
  const s = new Streamer();
  const chunks = [seg('Bonjour tout le monde.', 0, 2.4), seg('Comment ça va', 2.1, null)];
  s.update({ chunks, bufferStartSec: 0, bufferSec: 11, nowMs: 0 });
  const second = s.update({ chunks, bufferStartSec: 0, bufferSec: 11, nowMs: 1000 });
  assert.equal(second.trimToSec, 2.1);
});
