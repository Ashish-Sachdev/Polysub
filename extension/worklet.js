class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frameSize = Math.round(sampleRate / 10);
    this.buffer = new Float32Array(this.frameSize);
    this.filled = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    for (let i = 0; i < input[0].length; i += 1) {
      let sum = 0;
      for (let c = 0; c < input.length; c += 1) sum += input[c][i];
      this.buffer[this.filled] = sum / input.length;
      this.filled += 1;
      if (this.filled === this.frameSize) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(this.frameSize);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
