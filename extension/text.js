// Whisper sometimes loops on a phrase; keep one copy of anything repeated 3+ times in a row.
export function collapseRepeats(text) {
  const words = text.split(' ');
  const key = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  const out = [];
  let i = 0;
  while (i < words.length) {
    let collapsed = false;
    for (let n = 6; n >= 1; n -= 1) {
      if (i + n * 3 > words.length) continue;
      const unit = words.slice(i, i + n).map(key).join(' ');
      if (unit.trim() === '') continue;
      let reps = 1;
      while (i + (reps + 1) * n <= words.length && words.slice(i + reps * n, i + (reps + 1) * n).map(key).join(' ') === unit) reps += 1;
      if (reps >= 3) {
        out.push(...words.slice(i, i + n));
        i += reps * n;
        collapsed = true;
        break;
      }
    }
    if (!collapsed) {
      out.push(words[i]);
      i += 1;
    }
  }
  return out.join(' ');
}

export function looksLikeHallucination(text, speechSec) {
  const value = String(text ?? '').trim();
  if (!value) return true;
  const norm = value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const KNOWN = [
    'merci d avoir regardé',
    "merci d'avoir regardé",
    'sous titres réalisés par la communauté d amara org',
    'thanks for watching',
    'thank you for watching',
    'sous titrage st 501'
  ];
  if (KNOWN.includes(norm)) return true;
  const words = norm.split(' ').filter(Boolean);
  // Whisper loops on music; a 3-word phrase seen three times, or more than 6 words per second of speech, is not real speech.
  const counts = new Map();
  for (let i = 0; i + 3 <= words.length; i += 1) {
    const key = words.slice(i, i + 3).join(' ');
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (counts.get(key) >= 3) return true;
  }
  if (speechSec > 0 && words.length / speechSec > 6) return true;
  return false;
}

export function cleanTranscript(text) {
  const value = collapseRepeats(String(text ?? '').replace(/\s+/g, ' ').trim());
  if (/^[[(♪*].*[\])♪*]$/u.test(value)) return '';
  if (!/[\p{L}\p{N}]/u.test(value)) return '';
  return value;
}
