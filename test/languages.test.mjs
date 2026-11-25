import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LANGUAGES,
  DEFAULT_SETTINGS,
  getLanguage,
  translationModelFor
} from '../extension/languages.js';

test('french maps to whisper french', () => {
  assert.equal(getLanguage('fr').whisperLanguage, 'french');
});

test('unsupported language throws', () => {
  assert.throws(() => getLanguage('de'), /Unsupported language: de/);
});

test('every language has a translation model', () => {
  for (const language of Object.values(LANGUAGES)) {
    assert.ok(LANGUAGES[language.translateTo]);
    const model = translationModelFor(language.code, language.translateTo);
    assert.equal(typeof model, 'string');
    assert.ok(model.length > 0);
  }
});

test('missing pair throws', () => {
  assert.throws(() => translationModelFor('fr', 'de'), /No translation model for fr-de/);
});

test('default language is supported', () => {
  assert.doesNotThrow(() => getLanguage(DEFAULT_SETTINGS.audioLanguage));
});
