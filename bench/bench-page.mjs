import { pipeline, env } from '/extension/lib/transformers.min.js';
import { WHISPER_MODELS, backendConfig, maxNewTokens } from '/extension/models.js';
import { SpeechChunker } from '/extension/audio/chunker.js';
import { getLanguage } from '/extension/languages.js';
import { cleanTranscript } from '/extension/text.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = '/extension/lib/';

const FRAME = 1600;
const SAMPLE_RATE = 16000;

function log(line) {
  document.getElementById('log').textContent += `${line}\n`;
  console.log(line);
}

function decodeWav(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder('ascii');
  let offset = 12;
  let channels = 0;
  let bitsPerSample = 0;
  let pcm = null;

  while (offset + 8 <= view.byteLength) {
    const id = decoder.decode(new Uint8Array(arrayBuffer, offset, 4));
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      channels = view.getUint16(body + 2, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      pcm = new Int16Array(size / 2);
      for (let i = 0; i < pcm.length; i += 1) pcm[i] = view.getInt16(body + i * 2, true);
    }
    offset = body + size + (size % 2);
  }

  if (bitsPerSample !== 16) throw new Error('Only 16-bit PCM WAV is supported');
  if (!pcm) throw new Error('WAV file has no data chunk');

  const samples = new Float32Array(pcm.length / channels);
  for (let i = 0; i < samples.length; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) sum += pcm[i * channels + c];
    samples[i] = sum / channels / 32768;
  }
  return samples;
}

function chunkClip(samples) {
  const chunker = new SpeechChunker();
  const chunks = [];
  for (let i = 0; i + FRAME <= samples.length; i += FRAME) {
    const chunk = chunker.push(samples.subarray(i, i + FRAME).slice());
    if (chunk) chunks.push(chunk);
  }
  const last = chunker.flush();
  if (last) chunks.push(last);
  return chunks;
}

async function hasWebGPU() {
  if (!navigator.gpu) return false;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    // A software adapter (SwiftShader) is slower than wasm, so treat it as no WebGPU.
    if (!adapter || adapter.info?.isFallbackAdapter === true || adapter.info?.architecture === 'swiftshader') return false;
    return true;
  } catch {
    return false;
  }
}

async function runCase({ modelSize, device, clips }) {
  const config = device === 'webgpu' ? backendConfig(true) : backendConfig(false);
  const loadStart = performance.now();
  const asr = await pipeline('automatic-speech-recognition', WHISPER_MODELS[modelSize], config);
  const loadMs = Math.round(performance.now() - loadStart);

  await asr(new Float32Array(SAMPLE_RATE), { language: 'english', task: 'transcribe' });

  const rows = [];
  const transcripts = [];
  for (const clip of clips) {
    const samples = decodeWav(await (await fetch(`/bench/clips/${clip.file}`)).arrayBuffer());
    const language = getLanguage(clip.language);
    const texts = [];
    let index = 0;
    for (const chunk of chunkClip(samples)) {
      const t0 = performance.now();
      const output = await asr(chunk.samples, {
        language: language.whisperLanguage,
        task: 'transcribe',
        max_new_tokens: maxNewTokens(chunk.samples.length)
      });
      const latencyMs = performance.now() - t0;
      const audioMs = (chunk.samples.length / SAMPLE_RATE) * 1000;
      texts.push(cleanTranscript(output.text));
      rows.push({
        model: modelSize,
        device,
        clip: clip.file,
        language: clip.language,
        chunk: index,
        audio_ms: Math.round(audioMs),
        latency_ms: Math.round(latencyMs),
        rtf: Number((latencyMs / audioMs).toFixed(3))
      });
      index += 1;
    }
    transcripts.push({ model: modelSize, device, clip: clip.file, language: clip.language, hypothesis: texts.join(' ') });
    log(`${modelSize}/${device} ${clip.file}: ${texts.join(' ')}`);
  }

  if (typeof asr.dispose === 'function') await asr.dispose();
  return { loadMs, rows, transcripts };
}

window.runBench = async ({ models, devices, clips }) => {
  const webgpu = await hasWebGPU();
  const results = { webgpuAvailable: webgpu, cases: [], skipped: [] };
  for (const device of devices) {
    if (device === 'webgpu' && !webgpu) {
      results.skipped.push({ device, reason: 'no hardware WebGPU adapter (none, or software fallback only)' });
      continue;
    }
    for (const modelSize of models) {
      log(`running ${modelSize} on ${device}…`);
      const outcome = await runCase({ modelSize, device, clips });
      results.cases.push({ model: modelSize, device, ...outcome });
    }
  }
  return results;
};

window.benchReady = true;
