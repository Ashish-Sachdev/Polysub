import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscript, collapseRepeats } from '../extension/text.js';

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

test('collapseRepeats keeps one copy of a repeated phrase', () => {
  assert.equal(
    collapseRepeats('pour le dire, pour le dire, pour le dire, pour le dire, fin'),
    'pour le dire, fin'
  );
  assert.equal(collapseRepeats('non non non'), 'non');
});

test('collapseRepeats leaves short and non-adjacent repeats alone', () => {
  assert.equal(collapseRepeats('très très bien'), 'très très bien');
  assert.equal(collapseRepeats('a b a b'), 'a b a b');
  assert.equal(collapseRepeats('Bonjour le monde'), 'Bonjour le monde');
});

test('cleanTranscript collapses repetition loops', () => {
  assert.equal(cleanTranscript('oui oui oui oui'), 'oui');
});
