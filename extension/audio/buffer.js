// After a flush, drop only audio the flushed pass already saw (minus a short tail); audio that arrived during the pass has not been transcribed yet.
export function keepAfterFlush(buffer, snapshotEndSample, keepSamples = 3200) {
  return buffer.filter((e) => e.start + e.frame.length > snapshotEndSample - keepSamples);
}
