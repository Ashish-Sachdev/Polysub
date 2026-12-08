// Scheduling for ahead mode: which captured audio to transcribe, and how to keep its captions.

export function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 0.05) last.end = Math.max(last.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
}

export function rangeAt(ranges, t) {
  return ranges.find((r) => r.start <= t && t < r.end) ?? null;
}

// Next stretch of captured audio to transcribe: start at the playback position (skipping finished parts), up to 28 s, and keep clear of the still-growing edge unless playback is about to reach it.
export function nextWindow({ available, done, playback, maxWindow = 28, minWindow = 6, edgeMargin = 2, horizon = 120 }) {
  const avail = mergeRanges(available);
  const doneM = mergeRanges(done);
  let t = Math.max(0, playback - 1);
  while (rangeAt(doneM, t)) t = rangeAt(doneM, t).end;
  let r = rangeAt(avail, t);
  if (!r) {
    r = avail.find((x) => x.start > t) ?? null;
    if (!r) return null;
    t = r.start;
  }
  if (t > playback + horizon) return null;
  const urgent = t - playback < 4;
  const audioEdge = r === avail[avail.length - 1];
  const limit = audioEdge && !urgent ? r.end - edgeMargin : r.end;
  const end = Math.min(limit, t + maxWindow);
  const length = end - t;
  if (length <= 0.5) return null;
  if (length < minWindow && !urgent) return null;
  return { start: t, end, moreAudioAfter: end < r.end || !audioEdge };
}

export function keepSegments(chunks, windowLength, moreAudioAfter) {
  const ended = chunks.filter((chunk) => chunk.timestamp[1] != null);
  let kept = moreAudioAfter ? ended.filter((chunk) => chunk.timestamp[1] <= windowLength - 1) : ended;
  if (kept.length === 0 && ended.length > 0) kept = ended;
  const coveredUntil = kept.length > 0 ? kept[kept.length - 1].timestamp[1] : windowLength;
  return { kept, coveredUntil };
}

export function splitLine({ start, end, text }, maxChars = 84) {
  const words = String(text ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxChars) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  if (lines.length === 1) return [{ start, end, text: lines[0] }];

  const total = lines.reduce((sum, line) => sum + line.length, 0);
  const span = end - start;
  let consumed = 0;
  return lines.map((line, index) => {
    const lineStart = start + (span * consumed) / total;
    consumed += line.length;
    const lineEnd = index === lines.length - 1 ? end : start + (span * consumed) / total;
    return { start: lineStart, end: lineEnd, text: line };
  });
}
