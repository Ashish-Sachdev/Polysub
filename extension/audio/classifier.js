import { computeRms } from './levels.js';

export const DEFAULT_CLASSIFIER_OPTIONS = {
  sampleRate: 16000,
  minThreshold: 0.01,
  noiseMultiplier: 2.5,
  quietAlpha: 0.05,
  speechAlpha: 0.002,
  dipWindowFrames: 10,
  dipRatio: 0.5,
  dipMinSpeechMs: 1000,
  utteranceResetMs: 2000
};

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export class FrameClassifier {
  constructor(options = {}) {
    this.options = { ...DEFAULT_CLASSIFIER_OPTIONS, ...options };
    this.noiseFloor = 0.004;
    this.recent = [];
    this.utteranceSpeechMs = 0;
    this.trailingSilenceMs = 0;
  }

  get threshold() {
    return Math.max(this.options.minThreshold, this.noiseFloor * this.options.noiseMultiplier);
  }

  push(frame) {
    const o = this.options;
    const frameMs = (frame.length / o.sampleRate) * 1000;
    const rms = computeRms(frame);
    const recentMedian = median(this.recent);
    let speech = rms >= this.threshold;
    // Over a music bed the level never drops to silence; a dip relative to the last second marks the pause.
    if (speech && this.utteranceSpeechMs >= o.dipMinSpeechMs && rms < o.dipRatio * recentMedian) speech = false;
    this.recent.push(rms);
    if (this.recent.length > o.dipWindowFrames) this.recent.shift();
    this.noiseFloor += (speech ? o.speechAlpha : o.quietAlpha) * (rms - this.noiseFloor);
    if (speech) {
      this.utteranceSpeechMs += frameMs;
      this.trailingSilenceMs = 0;
    } else {
      this.trailingSilenceMs += frameMs;
      if (this.trailingSilenceMs >= o.utteranceResetMs) this.utteranceSpeechMs = 0;
    }
    return { rms, speech, trailingSilenceMs: this.trailingSilenceMs };
  }
}
