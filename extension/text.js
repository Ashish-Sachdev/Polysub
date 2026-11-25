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

export function cleanTranscript(text) {
  const value = collapseRepeats(String(text ?? '').replace(/\s+/g, ' ').trim());
  if (/^[[(♪*].*[\])♪*]$/u.test(value)) return '';
  if (!/[\p{L}\p{N}]/u.test(value)) return '';
  return value;
}
