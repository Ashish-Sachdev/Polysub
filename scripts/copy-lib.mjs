import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const libDir = path.join(root, 'extension', 'lib');
const files = [
  ['node_modules/@huggingface/transformers/dist/transformers.min.js', 'transformers.min.js'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.mjs'],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.asyncify.wasm']
];

mkdirSync(libDir, { recursive: true });

for (const [from, to] of files) {
  const source = path.join(root, from);
  if (!existsSync(source)) throw new Error(`Missing ${from}. Run npm install first.`);
  copyFileSync(source, path.join(libDir, to));
  console.log(`copied ${to}`);
}
