import { parseInit, parseFragment } from './fmp4.js';

const SAMPLE_RATE = 16000;

export function createAheadCapture({ onChunk, onError }) {
  const buffers = new Map();
  let chain = Promise.resolve();

  function stateFor(id) {
    let state = buffers.get(id);
    if (!state) {
      state = { init: null, track: null };
      buffers.set(id, state);
    }
    return state;
  }

  function handleInit(data) {
    const state = stateFor(data.id);
    state.init = data.bytes;
    state.track = parseInit(data.bytes);
  }

  async function handleFragment(data) {
    const state = buffers.get(data.id);
    if (!state?.track || !state.init) return;
    const info = parseFragment(data.bytes, state.track.audioTrackId);
    if (!info) return;
    const mediaStart = info.baseMediaDecodeTime / state.track.timescale + (data.timestampOffset || 0);
    const both = new Uint8Array(state.init.length + data.bytes.length);
    both.set(state.init);
    both.set(data.bytes, state.init.length);
    const audio = await new OfflineAudioContext(1, SAMPLE_RATE, SAMPLE_RATE).decodeAudioData(both.buffer);
    onChunk({ mediaStart, samples: audio.getChannelData(0), sampleRate: SAMPLE_RATE });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.lingualens !== 'append') return;
    const data = event.data;
    const bytes = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
    if (data.isInit) {
      handleInit({ ...data, bytes });
      return;
    }
    chain = chain
      .then(() => handleFragment({ ...data, bytes }))
      .catch((error) => onError(error));
  });

  return {
    arm() {
      window.postMessage({ lingualens: 'arm' }, '*');
    },
    disarm() {
      window.postMessage({ lingualens: 'disarm' }, '*');
    }
  };
}
