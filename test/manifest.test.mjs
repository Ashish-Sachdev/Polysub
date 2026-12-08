import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const extensionDir = fileURLToPath(new URL('../extension/', import.meta.url));
const manifest = JSON.parse(readFileSync(extensionDir + 'manifest.json', 'utf8'));

test('is manifest v3 with a module service worker', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.type, 'module');
});

test('has the required permissions', () => {
  for (const permission of ['tabCapture', 'offscreen', 'activeTab', 'storage', 'scripting']) {
    assert.ok(manifest.permissions.includes(permission));
  }
});

test('allows wasm in extension pages', () => {
  assert.ok(manifest.content_security_policy.extension_pages.includes("'wasm-unsafe-eval'"));
});

test('every referenced file exists', () => {
  const files = [manifest.background.service_worker, manifest.action.default_popup];
  for (const entry of manifest.content_scripts) {
    for (const js of entry.js) files.push(js);
  }
  for (const entry of manifest.web_accessible_resources) {
    for (const resource of entry.resources) {
      if (resource.includes('*')) continue; // glob entries are covered by the explicit list below
      files.push(resource);
    }
  }
  files.push(
    'offscreen.html',
    'offscreen.js',
    'worklet.js',
    'inference-worker.js',
    'inference-client.js',
    'popup.js',
    'popup.css',
    'languages.js',
    'audio/levels.js',
    'models.js',
    'text.js',
    'transcriber.js',
    'ml-env.js',
    'translator.js',
    'content/overlay.js',
    'content/layout.js',
    'content/tokenize.js',
    'hook.js',
    'ahead/fmp4.js',
    'ahead/capture.js',
    'ahead/pcm.js',
    'ahead/planner.js',
    'audio/chunker.js',
    'audio/classifier.js',
    'audio/scheduler.js',
    'audio/streamer.js',
    'audio/buffer.js',
    'srt.js',
    'vocab.js',
    'icons/icon-16.png',
    'icons/icon-32.png',
    'icons/icon-48.png',
    'icons/icon-128.png'
  );
  for (const file of files) assert.ok(existsSync(extensionDir + file), file);
});

test('content modules are web accessible', () => {
  assert.ok(manifest.web_accessible_resources[0].resources.includes('content/*.js'));
});

test('vocab module is web accessible', () => {
  assert.ok(manifest.web_accessible_resources[0].resources.includes('vocab.js'));
});

test('runtime libraries are copied into lib/', () => {
  for (const file of [
    'lib/transformers.min.js',
    'lib/ort-wasm-simd-threaded.asyncify.mjs',
    'lib/ort-wasm-simd-threaded.asyncify.wasm'
  ]) {
    assert.ok(existsSync(extensionDir + file), 'run npm run copy-lib');
  }
});
