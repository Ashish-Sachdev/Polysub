import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../extension/content/tokenize.js';

test('splits words and keeps whitespace tokens', () => {
  assert.deepEqual(tokenize('Bonjour, le monde !'), [
    { text: 'Bonjour,', word: 'bonjour' },
    { text: ' ', word: null },
    { text: 'le', word: 'le' },
    { text: ' ', word: null },
    { text: 'monde', word: 'monde' },
    { text: ' ', word: null },
    { text: '!', word: null }
  ]);
});

test('keeps apostrophes inside words', () => {
  assert.deepEqual(tokenize("l'homme"), [{ text: "l'homme", word: "l'homme" }]);
});

test('handles empty input', () => {
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize(undefined), []);
});

test('joins back into the original text', () => {
  assert.equal(tokenize('Ça  va').map((t) => t.text).join(''), 'Ça  va');
});
