import { computeRms } from './levels.js';

export const DEFAULT_CHUNKER_OPTIONS = {
  sampleRate: 16000,
  minThreshold: 0.01,
  noiseMultiplier: 2.5,
  quietAlpha: 0.05,
  speechAlpha: 0.002,
  preRollFrames: 2,
  minSpeechMs: 1000,
  endSilenceMs: 400,
  shortSpeechMs: 300,
  shortEndSilenceMs: 800,
  maxChunkMs: 6000,
  minSpeechRatio: 0.3,
  dipWindowFrames: 10,
  dipRatio: 0.5,
  dipMinSpeechMs: 1000,
  cutSearchMs: 1000
};

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export class SpeechChunker {
  constructor(options = {}) {
    this.options = { ...DEFAULT_CHUNKER_OPTIONS, ...options };
    this.noiseFloor = 0.004;
    this.totalSamples = 0;
    this.preRoll = [];
    this.recent = [];
    this.entries = [];
  }

  get threshold() {
    return Math.max(this.options.minThreshold, this.noiseFloor * this.options.noiseMultiplier);
  }

  frameMs(entry) {
    return (entry.frame.length / this.options.sampleRate) * 1000;
  }

  totalMs(entries) {
    return entries.reduce((sum, entry) => sum + this.frameMs(entry), 0);
  }

  speechMs(entries) {
    return entries.reduce((sum, entry) => sum + (entry.speech ? this.frameMs(entry) : 0), 0);
  }

  trailingSilence(entries) {
    let ms = 0;
    let samples = 0;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].speech) break;
      ms += this.frameMs(entries[i]);
      samples += entries[i].frame.length;
    }
    return { ms, samples };
  }

  push(frame) {
    const o = this.options;
    const frameStart = this.totalSamples;
    this.totalSamples += frame.length;
    const rms = computeRms(frame);
    const recentMedian = median(this.recent);
    let isSpeech = rms >= this.threshold;
    // Over a music bed the level never drops to silence; a dip relative to the last second marks the pause.
    if (isSpeech && this.entries.length > 0 && this.speechMs(this.entries) >= o.dipMinSpeechMs && rms < o.dipRatio * recentMedian) isSpeech = false;
    this.recent.push(rms);
    if (this.recent.length > o.dipWindowFrames) this.recent.shift();
    const alpha = isSpeech ? o.speechAlpha : o.quietAlpha;
    this.noiseFloor += alpha * (rms - this.noiseFloor);

    const entry = { frame, rms, speech: isSpeech, start: frameStart, preRoll: false };
    if (this.entries.length === 0) {
      if (!isSpeech) {
        this.preRoll.push({ ...entry, preRoll: true });
        if (this.preRoll.length > o.preRollFrames) this.preRoll.shift();
        return null;
      }
      this.entries = this.preRoll;
      this.preRoll = [];
    }
    this.entries.push(entry);

    const speech = this.speechMs(this.entries);
    const trailing = this.trailingSilence(this.entries).ms;
    if ((speech >= o.minSpeechMs && trailing >= o.endSilenceMs) || trailing >= o.shortEndSilenceMs) return this.emit(this.entries.length);
    if (this.totalMs(this.entries) >= o.maxChunkMs) return this.emit(this.cutCount());
    return null;
  }

  cutCount() {
    // At the length cap, cut at the quietest frame of the last second rather than mid-word.
    const n = Math.max(1, Math.round(this.options.cutSearchMs / this.frameMs(this.entries[this.entries.length - 1])));
    let best = this.entries.length - 1;
    for (let i = this.entries.length - 1; i >= Math.max(0, this.entries.length - n); i -= 1) {
      if (this.entries[i].rms < this.entries[best].rms) best = i;
    }
    return best + 1;
  }

  flush() {
    if (this.entries.length === 0) return null;
    return this.emit(this.entries.length);
  }

  emit(count) {
    const o = this.options;
    const emitted = this.entries.slice(0, count);
    const carried = this.entries.slice(count);
    this.entries = carried.some((e) => e.speech) ? carried : [];
    const length = emitted.reduce((sum, e) => sum + e.frame.length, 0);
    const samples = new Float32Array(length);
    let offset = 0;
    for (const e of emitted) {
      samples.set(e.frame, offset);
      offset += e.frame.length;
    }
    const trailing = this.trailingSilence(emitted);
    const preRollMs = this.totalMs(emitted.filter((e) => e.preRoll));
    const speechMs = this.speechMs(emitted);
    const voicedSpanMs = this.totalMs(emitted) - preRollMs - trailing.ms;
    const speechRatio = voicedSpanMs > 0 ? speechMs / voicedSpanMs : 0;
    const startSample = emitted[0].start;
    const chunk = { samples, startSample, endSample: startSample + length - trailing.samples, speechMs, speechRatio };
    // Mostly-silent chunks make Whisper hallucinate ("Thanks for watching"), so drop them.
    if (speechMs < o.shortSpeechMs || speechRatio < o.minSpeechRatio) return null;
    return chunk;
  }
}
