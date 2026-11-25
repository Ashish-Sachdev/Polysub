import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscript } from '../extension/text.js';

test('drops non-speech labels and empty text', () => {
  assert.equal(cleanTranscript('[Music]'), '');
  assert.equal(cleanTranscript('(applause)'), '');
  assert.equal(cleanTranscript('♪ ♪'), '');
  assert.equal(cleanTranscript('...'), '');
  assert.equal(cleanTranscript(undefined), '');
});

test('collapses whitespace but keeps punctuation', () => {
  assert.equal(cleanTranscript('  Bonjour   le monde '), 'Bonjour le monde');
  assert.equal(cleanTranscript('Ça va ?'), 'Ça va ?');
});
