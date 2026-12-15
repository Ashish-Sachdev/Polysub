import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LANGUAGES,
  DEFAULT_SETTINGS,
  getLanguage,
  languageForCode,
  languageName,
  translationModelFor,
  resolveCaptionMode,
  withCaptionMode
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

test('default language is auto-detect', () => {
  assert.equal(DEFAULT_SETTINGS.audioLanguage, 'auto');
});

test('languageForCode only returns supported languages', () => {
  assert.equal(languageForCode('fr').whisperLanguage, 'french');
  assert.equal(languageForCode('es'), null);
});

test('languageName gives the English display name', () => {
  assert.equal(languageName('es'), 'Spanish');
});

test('resolveCaptionMode returns an explicit valid mode', () => {
  assert.equal(resolveCaptionMode({ captionMode: 'translation' }), 'translation');
});

test('resolveCaptionMode migrates showTranslation false to original', () => {
  assert.equal(resolveCaptionMode({ showTranslation: false }), 'original');
});

test('resolveCaptionMode defaults to both', () => {
  assert.equal(resolveCaptionMode({}), 'both');
});

test('resolveCaptionMode falls back for an invalid mode', () => {
  assert.equal(resolveCaptionMode({ captionMode: 'bogus', showTranslation: false }), 'original');
});

test('withCaptionMode sets mode and derives showTranslation', () => {
  assert.deepEqual(withCaptionMode({ fontSize: 20 }, 'original'), {
    fontSize: 20,
    captionMode: 'original',
    showTranslation: false
  });
});

test('withCaptionMode keeps showTranslation true for translation', () => {
  assert.equal(withCaptionMode({}, 'translation').showTranslation, true);
});
