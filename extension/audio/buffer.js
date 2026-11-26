// After a flush, drop only audio the flushed pass already saw (minus a short tail); audio that arrived during the pass has not been transcribed yet.
export function keepAfterFlush(buffer, snapshotEndSample, keepSamples = 3200) {
  return buffer.filter((e) => e.start + e.frame.length > snapshotEndSample - keepSamples);
}

// Safety valve: if trimming ever stops (rejected passes, silent model), keep only the newest audio instead of letting every pass grow slower.
export function overflowCut(buffer, maxSec, keepSec = 2, sampleRate = 16000) {
  const total = buffer.reduce((sum, e) => sum + e.frame.length, 0);
  if (total <= maxSec * sampleRate) return null;
  const keep = keepSec * sampleRate;
  let kept = 0;
  let i = buffer.length;
  while (i > 0 && kept < keep) { i -= 1; kept += buffer[i].frame.length; }
  return buffer.slice(i);
}
