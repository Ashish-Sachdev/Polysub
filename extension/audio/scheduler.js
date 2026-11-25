// One inference at a time: word lookups first, then Whisper, and at most one caption translation between passes.
export function nextJob({ words, detect = false, passDue, captions, lastJob }) {
  if (words > 0) return 'word';
  if (detect) return 'detect';
  if (passDue && lastJob === 'caption') return 'pass';
  if (captions > 0 && lastJob === 'pass') return 'caption';
  if (passDue) return 'pass';
  if (captions > 0) return 'caption';
  return null;
}
