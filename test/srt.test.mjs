import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimestamp, segmentsToSrt } from '../extension/srt.js';

test('formatTimestamp pads hours, minutes, seconds and milliseconds', () => {
  assert.equal(formatTimestamp(0), '00:00:00,000');
  assert.equal(formatTimestamp(3661.5), '01:01:01,500');
  assert.equal(formatTimestamp(1.9996), '00:00:02,000');
  assert.equal(formatTimestamp(-3), '00:00:00,000');
  assert.equal(formatTimestamp(undefined), '00:00:00,000');
});

test('segmentsToSrt numbers kept segments and includes translations', () => {
  assert.equal(
    segmentsToSrt([
      { text: 'Bonjour', start: 1.2, end: 3.4, translation: 'Hello' },
      { text: '  ', start: 4, end: 5, translation: null },
      { text: 'Ça va ?', start: 5.5, end: 7, translation: null }
    ]),
    '1\n00:00:01,200 --> 00:00:03,400\nBonjour\nHello\n\n2\n00:00:05,500 --> 00:00:07,000\nÇa va ?\n'
  );
});

test('segmentsToSrt can omit translations', () => {
  const result = segmentsToSrt(
    [
      { text: 'Bonjour', start: 1.2, end: 3.4, translation: 'Hello' },
      { text: 'Ça va ?', start: 5.5, end: 7, translation: null }
    ],
    { includeTranslation: false }
  );
  assert.ok(result.startsWith('1\n00:00:01,200 --> 00:00:03,400\nBonjour\n\n2'), result);
});

test('cues last at least half a second', () => {
  assert.equal(
    segmentsToSrt([{ text: 'Oui', start: 2, end: 2, translation: null }]),
    '1\n00:00:02,000 --> 00:00:02,500\nOui\n'
  );
});

test('whitespace inside lines is flattened', () => {
  assert.equal(
    segmentsToSrt([{ text: 'a\n\nb', start: 0, end: 1, translation: 'c\n\nd' }]),
    '1\n00:00:00,000 --> 00:00:01,000\na b\nc d\n'
  );
});

test('segmentsToSrt returns an empty string without usable segments', () => {
  assert.equal(segmentsToSrt([]), '');
});
