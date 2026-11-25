import test from 'node:test';
import assert from 'node:assert/strict';
import { addVocabEntry, vocabToCsv, csvField } from '../extension/vocab.js';

test('addVocabEntry appends new words', () => {
  const entry = { word: 'Bonjour', translation: 'Hello', sentence: 'Bonjour, ça va ?', savedAt: '2026-11-25T10:00:00.000Z' };
  assert.deepEqual(addVocabEntry([], entry), [entry]);
});

test('addVocabEntry ignores the same word in the same sentence', () => {
  const list = [{ word: 'bonjour', translation: 'Hello', sentence: 'Bonjour, ça va ?' }];
  const result = addVocabEntry(list, { word: 'Bonjour', translation: 'Hi', sentence: 'Bonjour, ça va ?' });
  assert.equal(result, list);
});

test('addVocabEntry keeps the same word in another sentence', () => {
  const list = [{ word: 'bonjour', translation: 'Hello', sentence: 'Bonjour, ça va ?' }];
  const entry = { word: 'Bonjour', translation: 'Hi', sentence: 'Bonjour, madame.' };
  assert.deepEqual(addVocabEntry(list, entry), [...list, entry]);
});

test('csvField quotes separators, quotes and newlines', () => {
  assert.equal(csvField('plain'), 'plain');
  assert.equal(csvField('a,b'), '"a,b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField('line\nbreak'), '"line\nbreak"');
  assert.equal(csvField(undefined), '');
  assert.equal(csvField('#hashtag'), '"#hashtag"');
});

test('vocabToCsv writes Anki directives and one row per entry', () => {
  assert.equal(
    vocabToCsv([{ word: 'chat', translation: 'cat', sentence: 'Le chat, noir.', savedAt: '2026-11-25T12:00:00.000Z' }]),
    '#separator:comma\n#html:false\n#columns:word,translation,sentence,date\n#tags:lingualens\nchat,cat,"Le chat, noir.",2026-11-25\n'
  );
});
