export function normalize(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/'/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function wordErrorCounts(reference, hypothesis) {
  const ref = normalize(reference);
  const hyp = normalize(hypothesis);

  let previous = Array.from({ length: hyp.length + 1 }, (_, i) => i);
  for (let i = 1; i <= ref.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= hyp.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return { errors: previous[hyp.length], referenceWords: ref.length };
}

export function wordErrorRate(reference, hypothesis) {
  const { errors, referenceWords } = wordErrorCounts(reference, hypothesis);
  if (referenceWords === 0) return errors === 0 ? 0 : 1;
  return errors / referenceWords;
}
