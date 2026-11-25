class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frameSize = Math.round(sampleRate / 10);
    this.buffer = new Float32Array(this.frameSize);
    this.filled = 0;
    this.position = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const channels = input ? input.length : 0;
    const length = channels > 0 ? input[0].length : 128;
    for (let i = 0; i < length; i += 1) {
      // Write silence when the input has no channels, so sample positions stay continuous.
      let sample = 0;
      if (channels > 0) {
        let sum = 0;
        for (let c = 0; c < channels; c += 1) sum += input[c][i];
        sample = sum / channels;
      }
      this.buffer[this.filled] = sample;
      this.filled += 1;
      if (this.filled === this.frameSize) {
        const start = this.position + i + 1 - this.frameSize;
        this.port.postMessage({ frame: this.buffer, start }, [this.buffer.buffer]);
        this.buffer = new Float32Array(this.frameSize);
        this.filled = 0;
      }
    }
    this.position += length;
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
