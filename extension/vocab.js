export function addVocabEntry(list, entry) {
  const word = entry.word.toLowerCase();
  if (list.some((existing) => existing.word.toLowerCase() === word && existing.sentence === entry.sentence)) return list;
  return [...list, entry];
}

export function csvField(value) {
  const text = String(value ?? '');
  return /[",\n\r]|^#/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Anki reads the leading #directives, so the file imports without choosing a separator or field mapping.
export function vocabToCsv(entries) {
  const lines = ['#separator:comma', '#html:false', '#columns:word,translation,sentence,date', '#tags:lingualens'];
  for (const entry of entries) {
    lines.push([entry.word, entry.translation, entry.sentence, entry.savedAt ? localDate(entry.savedAt) : ''].map(csvField).join(','));
  }
  return lines.join('\n') + '\n';
}

export function localDate(value) {
  return new Date(value).toLocaleDateString('sv-SE');
}
