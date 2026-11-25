import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, wordErrorCounts, wordErrorRate } from '../bench/wer.mjs';

test('identical text has zero error', () => {
  assert.equal(wordErrorRate('the cat sat down', 'the cat sat down'), 0);
});

test('counts substitutions over reference length', () => {
  assert.equal(wordErrorRate('the cat sat down', 'the cat sat up'), 0.25);
});

test('ignores case, punctuation and accents in casing', () => {
  assert.equal(wordErrorRate('Bonjour, le Monde!', 'bonjour le monde'), 0);
});

test('treats curly and straight apostrophes alike', () => {
  assert.equal(wordErrorRate("d'eux", 'd’eux'), 0);
});

test('counts insertions', () => {
  const result = wordErrorRate('a b c', 'a x b c');
  assert.ok(Math.abs(result - 1 / 3) < 1e-9);
});

test('empty hypothesis against non-empty reference', () => {
  assert.equal(wordErrorRate('one two', ''), 1);
});

test('empty reference and hypothesis', () => {
  assert.equal(wordErrorRate('', ''), 0);
});

test('normalize strips punctuation and folds case', () => {
  assert.deepEqual(normalize('Ça VA, très bien!'), ['ça', 'va', 'très', 'bien']);
});

test('wordErrorCounts returns raw counts', () => {
  assert.deepEqual(wordErrorCounts('the cat sat down', 'the cat sat up'), { errors: 1, referenceWords: 4 });
  assert.deepEqual(wordErrorCounts('', 'a'), { errors: 1, referenceWords: 0 });
});
