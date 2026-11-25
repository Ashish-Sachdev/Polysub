import { computeRms } from './levels.js';

export const DEFAULT_CHUNKER_OPTIONS = {
  sampleRate: 16000,
  minThreshold: 0.01,
  noiseMultiplier: 2.5,
  quietAlpha: 0.05,
  speechAlpha: 0.002,
  preRollFrames: 2,
  minSpeechMs: 1500,
  endSilenceMs: 400,
  shortSpeechMs: 300,
  shortEndSilenceMs: 1200,
  maxChunkMs: 10000,
  minSpeechRatio: 0.3
};

export class SpeechChunker {
  constructor(options = {}) {
    this.options = { ...DEFAULT_CHUNKER_OPTIONS, ...options };
    this.noiseFloor = 0.004;
    this.totalSamples = 0;
    this.preRoll = [];
    this.reset();
  }

  reset() {
    this.frames = [];
    this.startSample = 0;
    this.bufferMs = 0;
    this.preRollMs = 0;
    this.speechMs = 0;
    this.trailingSilenceMs = 0;
    this.trailingSilenceSamples = 0;
  }

  get threshold() {
    return Math.max(this.options.minThreshold, this.noiseFloor * this.options.noiseMultiplier);
  }

  push(frame) {
    const { sampleRate, quietAlpha, speechAlpha, preRollFrames, minSpeechMs, endSilenceMs, shortEndSilenceMs, maxChunkMs } = this.options;
    const frameMs = (frame.length / sampleRate) * 1000;
    const frameStart = this.totalSamples;
    this.totalSamples += frame.length;
    const rms = computeRms(frame);
    const isSpeech = rms >= this.threshold;
    const alpha = isSpeech ? speechAlpha : quietAlpha;
    this.noiseFloor += alpha * (rms - this.noiseFloor);

    if (this.frames.length === 0) {
      if (!isSpeech) {
        this.preRoll.push({ frame, start: frameStart });
        if (this.preRoll.length > preRollFrames) this.preRoll.shift();
        return null;
      }
      this.startSample = this.preRoll.length > 0 ? this.preRoll[0].start : frameStart;
      for (const entry of this.preRoll) {
        this.frames.push(entry.frame);
        this.preRollMs += (entry.frame.length / sampleRate) * 1000;
      }
      this.bufferMs = this.preRollMs;
      this.preRoll = [];
    }

    this.frames.push(frame);
    this.bufferMs += frameMs;
    if (isSpeech) {
      this.speechMs += frameMs;
      this.trailingSilenceMs = 0;
      this.trailingSilenceSamples = 0;
    } else {
      this.trailingSilenceMs += frameMs;
      this.trailingSilenceSamples += frame.length;
    }

    const longDone = this.speechMs >= minSpeechMs && this.trailingSilenceMs >= endSilenceMs;
    const shortDone = this.trailingSilenceMs >= shortEndSilenceMs;
    if (longDone || shortDone || this.bufferMs >= maxChunkMs) return this.emit();
    return null;
  }

  flush() {
    if (this.frames.length === 0) return null;
    return this.emit();
  }

  emit() {
    const { shortSpeechMs, minSpeechRatio } = this.options;
    const length = this.frames.reduce((sum, f) => sum + f.length, 0);
    const samples = new Float32Array(length);
    let offset = 0;
    for (const f of this.frames) {
      samples.set(f, offset);
      offset += f.length;
    }
    const voicedSpanMs = this.bufferMs - this.preRollMs - this.trailingSilenceMs;
    const speechRatio = voicedSpanMs > 0 ? this.speechMs / voicedSpanMs : 0;
    const chunk = { samples, startSample: this.startSample, endSample: this.startSample + length - this.trailingSilenceSamples, speechMs: this.speechMs, speechRatio };
    this.reset();
    // Mostly-silent chunks make Whisper hallucinate ("Thanks for watching"), so drop them.
    if (chunk.speechMs < shortSpeechMs || chunk.speechRatio < minSpeechRatio) return null;
    return chunk;
  }
}
