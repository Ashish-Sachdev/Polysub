export const LANGUAGES = {
  en: { code: 'en', label: 'English', whisperLanguage: 'english', translateTo: 'fr' },
  fr: { code: 'fr', label: 'French', whisperLanguage: 'french', translateTo: 'en' }
};

export const TRANSLATION_MODELS = {
  'fr-en': 'Xenova/opus-mt-fr-en',
  'en-fr': 'Xenova/opus-mt-en-fr'
};

export const DEFAULT_SETTINGS = {
  audioLanguage: 'fr',
  modelSize: 'auto',
  showTranslation: true,
  fontSize: 28
};

export function getLanguage(code) {
  const language = LANGUAGES[code];
  if (!language) throw new Error(`Unsupported language: ${code}`);
  return language;
}

export function translationModelFor(from, to) {
  const model = TRANSLATION_MODELS[`${from}-${to}`];
  if (!model) throw new Error(`No translation model for ${from}-${to}`);
  return model;
}
