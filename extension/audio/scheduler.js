// Two lanes that run in parallel: Whisper (detect, then passes) and translation (word lookups first, then captions newest first).
export function nextWhisperJob({ detect, passDue }) {
  if (detect) return 'detect';
  if (passDue) return 'pass';
  return null;
}

export function nextTranslateJob({ words, captions }) {
  if (words > 0) return 'word';
  if (captions > 0) return 'caption';
  return null;
}
