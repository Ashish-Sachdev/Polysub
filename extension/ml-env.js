import { pipeline, Tensor, env } from './lib/transformers.min.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = false;
// A string prefix, not an object: the object form loads the runtime from a blob: URL, which the extension CSP blocks.
env.backends.onnx.wasm.wasmPaths = new URL('./lib/', import.meta.url).href;

// Inference runs in a dedicated worker (chrome.runtime is not available there); no ORT proxy worker, which would need a blob: URL.
env.backends.onnx.wasm.proxy = false;
env.backends.onnx.wasm.numThreads = 1;

export { pipeline, Tensor };
