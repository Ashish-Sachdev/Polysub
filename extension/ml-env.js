import { pipeline, env } from './lib/transformers.min.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.useWasmCache = false;
// A string prefix, not an object: the object form loads the runtime from a blob: URL, which the extension CSP blocks.
env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('lib/');

export { pipeline };
