# Handoff: where PolySub stands (v0.4.1, 2026-12-15)

## The user

- Uses Brave on Windows or Mac, with an NVIDIA Turing GPU and WebGPU working: the popup showed `WebGPU (nvidia turing)`.
- Watches movies on a streaming site whose player sits in a cross-origin iframe. There `video.currentSrc` is `blob:` (MSE) and `video.mediaKeys === null` (no DRM).
- Wants captions **like YouTube**: in sync, phrase by phrase, no lag.
- Prefers action over questions, and short, honest status updates.

## What's done (all on `main`)

| Version | What |
|---|---|
| 0.1.0 | M1–M5: capture + playback, VAD + Whisper, overlay + translation, click-to-save vocab, SRT/Anki export, popup, bench, README, LinkedIn kit |
| 0.2.x | Streaming live captions (LocalAgreement-2). Inference moved into a module Worker, because blocking the offscreen main thread dropped about 60% of AudioWorklet frames. Fixed lost words after pauses |
| 0.3.0 | Auto language detection, by reading Whisper's language token: transformers.js forces English when no language is given. Mismatch warning. Overlay avoids native captions |
| 0.3.1 | Separate translation worker, so it no longer stalls GPU Whisper. One subtitle block. Honest lag stats |
| 0.3.2 | Fixed the runaway buffer: the hallucination filter rejected natural repeated phrases, so trims stopped. Only back-to-back loops are rejected now, plus an overflow safety valve |
| 0.4.0 | **Ahead mode** (A1 capture, A2a ahead transcription, A2b synced display) |

## Key decisions and why

1. **Ahead mode is the real fix for "like YouTube".**
   - Live Whisper can't be instant: every pass re-reads a 30 s window, so on the user's GPU it ran 1.7–8 s per pass.
   - Players buffer 20–30 s ahead. Hooking `SourceBuffer.appendBuffer` in the main world (all frames, document_start) gets that audio for free.
   - fMP4 fragments decode one at a time with `OfflineAudioContext.decodeAudioData(init + fragment)`; the durations sum exactly. Choose the audio track by its `hdlr` type, `soun`.
2. **Ahead captions use full windows** of up to 28 s with `return_timestamps: true`, so accuracy is better than live: WER 0.21 against 0.28–0.37 live.
3. **Sessions start live and switch to ahead** when a frame delivers stream audio. The tabCapture streamId must be used immediately, so live acts as the fallback, and capture stops on the switch, which un-mutes the tab.
4. **PCM crosses chrome.runtime messaging as base64 Int16**, because messaging is JSON.
5. **No COOP/COEP for threaded wasm.** Measured: Chrome then refuses `getUserMedia` for tab capture in the offscreen document.
6. **Prefix decoding** (feeding locked words as decoder input) was tried and **parked** on branch `experiment/prefix-decoding`: about 30% faster on CPU, but it rarely triggers, and on long buffers it dropped phrases.
7. Moonshine (fast streaming ASR) is English-only, so it doesn't suit French.

## Known issues and next tasks (A3 and beyond)

- [x] (done in 0.4.1) **The ahead-mode pause test is weak.** It pauses after the clip has ended. Pause mid-playback and assert the caption holds.
- [x] (fixed in 0.4.1, ping targets frameId 0; rerun smoke many times to confirm) **Flake:** "capture survives in-page (pushState) navigation" failed 2 of 24 smoke runs. The likely fix is to make `pingDocument` in `background.js` target `{ frameId: 0 }` explicitly, now that content.js runs in all frames.
- [x] (done in 0.4.1) **README:** add an ahead-mode section (how it works, sites it works on, DRM limits, the 40 MB rolling cache in hook.js) and mermaid for the hook → content → background → offscreen path.
- [ ] **Field-test ahead mode on the user's site.** Not confirmed yet. If the popup stays in live mode, inspect what the player appends: WebM/Opus segments aren't supported yet, and some players use separate audio SourceBuffers.
- [ ] **Ahead mode doesn't handle WebM/Opus segments** (YouTube-style DASH WebM). It falls back to live.
- [ ] **WebGPU numbers are unmeasured** in the README; ask the user to run `npm run bench -- --headed --browser=<Brave path>`.
- [ ] Optional: a GitHub Release with the built zip. This needs the user, because cloud sessions get a 403 on release creation.
- [ ] The user asked to "always use /ponytail". That skill didn't exist in the old session; check whether the new session has it.

## Test fixtures

- `test/fixtures/speech-*.wav`: LibriSpeech / MLS, CC BY 4.0.
- `test/fixtures/hls*`: fMP4 HLS streams generated with ffmpeg.
- `test/fixtures/hls-page`: top page plus a cross-origin player using a vendored hls.js 1.5.20.
- `bench/clips`: 5 EN + 5 FR clips with references.
