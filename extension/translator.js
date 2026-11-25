import { pipeline } from './ml-env.js';
import { translationModelFor } from './languages.js';

export async function createTranslator(from, to) {
  const modelId = translationModelFor(from, to);
  const translate = await pipeline('translation', modelId, { device: 'wasm', dtype: 'q8' });
  await translate('Bonjour.');
  return {
    modelId,
    async translate(text) {
      const output = await translate(text);
      return output[0].translation_text.trim();
    }
  };
}
