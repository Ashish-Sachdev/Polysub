import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscript, collapseRepeats, looksLikeHallucination } from '../extension/text.js';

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

test('looksLikeHallucination rejects empty, known boilerplate, loops and too-fast text', () => {
  assert.equal(looksLikeHallucination('', 5), true);
  assert.equal(looksLikeHallucination('Merci d’avoir regardé !', 5), true);
  assert.equal(looksLikeHallucination('Thanks for watching.', 5), true);
  assert.equal(looksLikeHallucination('pour le dire, pour le dire, pour le dire', 5), true);
  assert.equal(looksLikeHallucination('un deux trois quatre cinq six sept huit neuf dix onze douze treize', 2), true);
  assert.equal(looksLikeHallucination('Bonjour à tous, bienvenue dans le podcast.', 5), false);
});

test('looksLikeHallucination allows natural speech with scattered repeats', () => {
  assert.equal(
    looksLikeHallucination("Okay, I'm gonna let this and then I'm gonna let this I like that this guy actually has a lot of things and I'm gonna let", 10),
    false
  );
  assert.equal(looksLikeHallucination('non non non', 2), false);
  assert.equal(looksLikeHallucination('oui oui oui oui', 2), true);
});
