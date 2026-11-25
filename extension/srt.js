export function formatTimestamp(seconds) {
  const totalMs = Math.round(Math.max(0, Number(seconds) || 0) * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function segmentsToSrt(segments, { includeTranslation = true } = {}) {
  const kept = segments.filter((s) => s.text.trim() !== '');
  const blocks = kept.map((s, index) => {
    const text = s.text.replace(/\s+/g, ' ').trim();
    // Players drop zero-length cues; give every cue at least half a second.
    const end = Math.max(s.end, s.start + 0.5);
    let block = `${index + 1}\n${formatTimestamp(s.start)} --> ${formatTimestamp(end)}\n${text}`;
    if (includeTranslation && typeof s.translation === 'string') {
      const translation = s.translation.replace(/\s+/g, ' ').trim();
      if (translation !== '') block += `\n${translation}`;
    }
    return block;
  });
  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '';
}
