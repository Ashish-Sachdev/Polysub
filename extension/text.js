export function cleanTranscript(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (/^[[(♪*].*[\])♪*]$/u.test(value)) return '';
  if (!/[\p{L}\p{N}]/u.test(value)) return '';
  return value;
}
