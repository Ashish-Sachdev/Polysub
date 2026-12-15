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
  captionMode: 'both',
  fontSize: 28
};

export const CAPTION_MODES = ['both', 'original', 'translation'];

export function resolveCaptionMode(settings) {
  if (CAPTION_MODES.includes(settings?.captionMode)) return settings.captionMode;
  return settings?.showTranslation === false ? 'original' : 'both';
}

export function withCaptionMode(settings, mode) {
  return { ...settings, captionMode: mode, showTranslation: mode !== 'original' };
}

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
