| Model | Device | Language | Mean latency / chunk | p90 latency | RTF | WER |
|---|---|---|---|---|---|---|
| whisper-tiny | wasm | EN | 1960 ms | 2124 ms | 0.616 | 17.0% |
| whisper-tiny | wasm | FR | 2107 ms | 2512 ms | 0.601 | 66.7% |
| whisper-base | wasm | EN | 3982 ms | 4481 ms | 1.263 | 8.9% |
| whisper-base | wasm | FR | 4198 ms | 4903 ms | 1.197 | 48.2% |

_webgpu skipped: no hardware WebGPU adapter (none, or software fallback only)._

Clips: 5 EN (LibriSpeech) + 5 FR (Multilingual LibriSpeech), 6–14 s each, chunked by the extension's VAD. Browser: chromium 158.0.8127.36 (headless). Run on 2026-11-25.
