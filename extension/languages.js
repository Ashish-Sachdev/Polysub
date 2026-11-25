export const LANGUAGES = {
  en: { code: 'en', label: 'English', whisperLanguage: 'english', translateTo: 'fr' },
  fr: { code: 'fr', label: 'French', whisperLanguage: 'french', translateTo: 'en' }
};

export const TRANSLATION_MODELS = {
  'fr-en': 'Xenova/opus-mt-fr-en',
  'en-fr': 'Xenova/opus-mt-en-fr'
};

export const AUTO_LANGUAGE = 'auto';

export const DEFAULT_SETTINGS = {
  audioLanguage: AUTO_LANGUAGE,
  modelSize: 'auto',
  showTranslation: true,
  fontSize: 28
};

export function getLanguage(code) {
  const language = LANGUAGES[code];
  if (!language) throw new Error(`Unsupported language: ${code}`);
  return language;
}

export function languageForCode(code) {
  return LANGUAGES[code] ?? null;
}

export function languageName(code) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function translationModelFor(from, to) {
  const model = TRANSLATION_MODELS[`${from}-${to}`];
  if (!model) throw new Error(`No translation model for ${from}-${to}`);
  return model;
}
