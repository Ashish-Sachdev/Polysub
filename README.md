<p align="center"><img src="extension/icons/icon-128.png" width="96" alt="PolySub icon"></p>

<h1 align="center">PolySub</h1>

<p align="center"><b>Live subtitles for any tab's audio, running 100% in your browser.</b><br>
Built for learning French from movies on sites that have no subtitles.</p>

---

## 🔒 100% on-device

**No API keys. No server. No audio ever leaves your browser.**

Speech recognition (OpenAI Whisper) and translation (MarianMT / OPUS-MT) run locally through [transformers.js](https://github.com/huggingface/transformers.js) and ONNX Runtime Web. Whisper uses your GPU via WebGPU when it's available and your CPU via WebAssembly otherwise; translation always runs on WebAssembly. The extension makes exactly one kind of network request: downloading the model weights from Hugging Face the first time you use a model. After that they are served from the browser cache, and PolySub works offline.

## What it does

Pick the audio language, press **Start**, and PolySub listens to whatever the current tab is playing and puts subtitles over the video:

```
            ┌──────────────────────────────────────┐
            │  Il se trouva que pas un d'eux       │   ← what was said (large)
            │  ne lui convenait.                   │
            │  It turned out none of them suited   │   ← translation (smaller, dimmer)
            │  her.                                │
            └──────────────────────────────────────┘
```

Choose what the subtitles show: the original, the translation (the other language, so English audio can show French), or both. Click any word to see its translation, then **Save** it. At the end of the session, export your vocab to Anki and the transcript to an `.srt` file.

## Features

- **Live transcription of any tab**: streaming sites without subtitles, YouTube videos without captions, news streams, podcasts.
- **Learner mode**: the original line plus a translation underneath (FR→EN for French audio, EN→FR for English audio). Toggle the translation off when you want to test yourself.
- **Click-to-translate words** with a one-click **Save** that keeps the full sentence as context. The subtitles freeze while the word card is open, so the line you are studying doesn't scroll away.
- **Anki-ready vocab export** (`word, translation, sentence, date`, with Anki's `#columns` header so it imports with no setup).
- **SRT export** of the session's transcript, with timestamps relative to when you pressed Start.
- **Netflix-style overlay**: a semi-transparent pill over the largest video on the page, which follows resizes and goes fullscreen with the player. Up to two lines show at once, and each fades after 7 seconds. A Shadow DOM keeps page CSS from breaking it.
- **Survives autoplay**: keeps running when a site like YouTube moves to the next video in the same page, and stops cleanly when you navigate to a different page or close the tab.
- **Model choice**: *Auto* (base on WebGPU, tiny on CPU), or Whisper tiny, base or small. Download progress shows in the popup and on the page.
- **Real-time streaming captions**: text follows continuous speech, so podcasts with no pauses work. Words lock in once Whisper is sure of them; the still-changing tail shows dimmed in italics.
- **Live diagnostics** in the popup: device, model, how far behind the text is, and whether any audio was lost.
- **You still hear the movie**: tab capture mutes the tab, so PolySub plays the audio back to you.
- **Guards against Whisper's failure modes**: passes with no speech are skipped, output length is capped, and output that loops (a 3-word phrase three times), runs faster than 6 words per second, or is a known phantom phrase ("Thanks for watching!", "Merci d'avoir regardé") is rejected. A "No audio detected" hint appears if the tab goes silent.
- **Extensible languages**: v1 ships English and French; adding a language is one entry in [`extension/languages.js`](extension/languages.js) plus a translation model id.

## Install (developer mode)

Requirements: Chrome 116+ or another recent Chromium browser (Brave, Edge, Arc), and Node.js 18+.

```bash
git clone https://github.com/Ashish-Sachdev/PolySub.git
cd PolySub
npm install        # also copies transformers.js + the ONNX runtime into extension/lib/
```

1. Open `chrome://extensions` (`brave://extensions` in Brave, `edge://extensions` in Edge) and switch on **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Open a tab with a video, click the PolySub icon, pick **Audio language**, and press **Start**.

The first start downloads the models: whisper-base is about 80 MB on CPU (about 200 MB for the WebGPU variant), and the translation model is about 110 MB. Later starts load them from the browser cache.

**Brave:** works the same way. Shields don't apply to the extension's own pages. Check `brave://gpu` for "WebGPU: Hardware accelerated"; if it isn't, pick `tiny` in the popup.

## How it works

```mermaid
flowchart LR
  subgraph Tab["Video tab"]
    V["&lt;video&gt;"]
    C["content.js<br/>Shadow DOM overlay<br/>live line · click-to-save"]
  end
  subgraph Ext["Extension"]
    P["popup<br/>settings · Start/Stop<br/>exports · diagnostics"]
    B["background.js<br/>service worker<br/>routing · transcript store"]
    subgraph O["offscreen document"]
      A1["AudioContext<br/>playback → speakers"]
      A2["AudioWorklet 16 kHz<br/>stamped 100 ms frames"]
      CL["speech/pause<br/>classifier"]
      BUF["rolling buffer"]
      S["scheduler +<br/>Streamer (LocalAgreement-2)"]
    end
    IW["inference worker<br/>Whisper · OPUS-MT<br/>(transformers.js)"]
  end
  HF[("Hugging Face<br/>model weights<br/>(first run only)")]

  P -- "tabCapture streamId" --> B
  B -- "start + settings" --> O
  V -. "tab audio" .-> A1
  V -. "tab audio" .-> A2
  A2 --> CL --> BUF --> S
  S <-- "transcribe / translate" --> IW
  S -- "live · caption · translation" --> B
  B -- "chrome.tabs.sendMessage" --> C
  C -- "translate-word" --> B
  B -- "translate-word" --> S
  HF -. "cached" .-> IW
```

1. **Popup.** On **Start**, the popup calls `chrome.tabCapture.getMediaStreamId()` (it needs the click's user gesture) and hands the id to the background service worker.
2. **Background.** It creates an [offscreen document](https://developer.chrome.com/docs/extensions/reference/api/offscreen) (`USER_MEDIA`, `AUDIO_PLAYBACK`), forwards the stream id and settings, and relays every caption to the right tab. Offscreen documents can't use `chrome.tabs`. Every message carries a `target` field, so each context handles only its own.
3. **Offscreen capture.** `getUserMedia({chromeMediaSource: 'tab'})` opens the stream. One `AudioContext` plays it back to the speakers; a second at 16 kHz feeds an `AudioWorklet` that posts 100 ms mono frames, each stamped with its absolute sample position.
4. **Streaming.** Frames go into a rolling buffer. As soon as the previous pass finishes and at least 1 s of new audio has arrived (0.5 s on WebGPU), Whisper re-transcribes the whole buffer. A word is committed once two consecutive passes agree on it (LocalAgreement-2). Committed words stay put; the newest, still-changing words show dimmed. A line closes on a sentence end, at 84 characters, after about 2 s without new words, or at a pause, and becomes a final caption. The buffer is trimmed behind committed text (at 6/10/14 s on CPU, 10/15/20 s on WebGPU), so passes stay short.
5. **Inference worker.** Whisper and OPUS-MT run in a dedicated module Worker. On CPU a pass blocks its thread for 2–4 s; when that thread was the offscreen page, audio frames for that window were lost (only 89 of 224 arrived in a 22 s test). With the worker, 224–225 of 225 arrive. One scheduler orders every inference: word lookups first, then Whisper passes, then at most one caption translation between passes. Whisper uses WebGPU (`encoder fp32`, `decoder q4`) when a hardware adapter exists and falls back to WASM (`q8`).
6. **Translation.** Closed lines are translated and the translation arrives as a follow-up message, so the original never waits for it. Repeat word lookups are cached.
7. **Exports.** The background keeps the transcript in `chrome.storage.session` (it survives Stop, unlike the offscreen document). Saved words live in `chrome.storage.local`. SRT times are seconds since you pressed Start.

## Ahead mode

On sites that stream through Media Source Extensions (MSE) without DRM, PolySub can show captions in sync with the video, like YouTube, instead of trailing the speaker.

```mermaid
flowchart LR
  subgraph Page["Player page (any frame, even cross-origin)"]
    PL["site player"]
    H["hook.js<br/>main world<br/>wraps SourceBuffer.appendBuffer<br/>40 MB rolling cache"]
    C["content.js<br/>overlay · video.currentTime"]
  end
  subgraph Ext["Extension"]
    B["background.js<br/>routing · mode switch"]
    subgraph O["offscreen document"]
      D["fMP4 audio decode<br/>OfflineAudioContext"]
      PLN["planner<br/>next 28 s window"]
    end
    IW["inference worker<br/>Whisper · OPUS-MT"]
  end

  PL -- "appendBuffer(segment)" --> H
  H -- "copy (postMessage)" --> C
  C -- "segments" --> B
  B -- "segments" --> D
  D -- "16 kHz PCM" --> PLN
  PLN <-- "transcribe" --> IW
  PLN -- "captions with movie timestamps" --> B
  B --> C
  C -- "show when currentTime reaches caption" --> PL
```

1. **Hook.** `hook.js` runs in the page's own JavaScript world, in every frame, so it also works when the player sits in a cross-origin iframe. It copies each segment the player appends and keeps the most recent ones in a rolling cache capped at 40 MB. Video and audio segments share this cache. Nothing is stored on disk or sent off the device.
2. **Decode.** On Start, a session begins in live mode. When a frame delivers stream audio, the session switches to ahead mode and stops tab capture, which un-mutes the tab. The offscreen document picks the audio track by its `hdlr` type (`soun`) and decodes fragments one at a time with `decodeAudioData(init + fragment)`.
3. **Transcribe ahead.** Whisper transcribes windows of up to 28 s with segment timestamps, ahead of playback. Players buffer roughly 20–30 s ahead, so captions are ready before they are due. Full windows are more accurate than live passes: WER 0.21 against 0.28–0.37 live in the e2e test (whisper-tiny on CPU).
4. **Display.** Each caption carries movie time. The overlay shows it when `video.currentTime` reaches it, and pause and seek work as expected.

**Works on:** sites whose player appends fragmented MP4 (H.264/AAC, HLS or DASH through MSE) to a `SourceBuffer`, with no DRM. **Falls back to live mode** on: DRM streams (the browser hides the decrypted audio, and PolySub never tries to bypass DRM), WebM/Opus segments (not supported yet), and players that don't use MSE.

**Limits.** The 40 MB cache is shared by video and audio, so on very high-bitrate streams it holds less than 30 s of audio; this has not been measured on real sites. The popup shows which mode is active.

## Benchmarks

`npm run bench` feeds 10 short clips (5 English from LibriSpeech, 5 French from Multilingual LibriSpeech) through a pause-based chunker and the bundled transformers.js the extension uses, and records per-chunk latency, real-time factor and word error rate. Raw results are in [`bench/results/`](bench/results/).

**Per-pass model cost.** The bench decodes the WAV files directly (no tab capture) and transcribes fixed 2–10 s chunks, so it measures how fast each model is. Measured on a 4-vCPU cloud Linux box with **no GPU** (headless Chromium, single-threaded WASM):

| Model | Device | Language | Mean latency / chunk | p90 latency | RTF | WER |
|---|---|---|---|---|---|---|
| whisper-tiny | wasm | EN | 1960 ms | 2124 ms | 0.616 | 17.0% |
| whisper-tiny | wasm | FR | 2107 ms | 2512 ms | 0.601 | 66.7% |
| whisper-base | wasm | EN | 3982 ms | 4481 ms | 1.263 | 8.9% |
| whisper-base | wasm | FR | 4198 ms | 4903 ms | 1.197 | 48.2% |

_webgpu skipped: no hardware WebGPU adapter (none, or software fallback only)._

Clips: 5 EN (LibriSpeech) + 5 FR (Multilingual LibriSpeech), 6–14 s each, chunked by the extension's VAD. Browser: chromium 158.0.8127.36 (headless). Run on 2026-11-25.

**Live streaming, end to end.** `npm run test:e2e:stream` plays 22.4 s of continuous English speech in a tab and captures it for real (same box, CPU only, whisper-tiny):

| Metric | Measured |
|---|---|
| First text on screen | ≤ 6 s after speech starts |
| Pass time (text runs ~1 pass behind) | 3.3–3.7 s |
| Audio frames delivered | 224–225 of 225 |
| Longest run of missing words | 0–1 |
| WER, committed captions | 0.26–0.37 |

**Which model should I pick?**
- **Leave it on Auto.** It picks `base` on WebGPU and `tiny` on CPU.
- **CPU only:** `tiny` keeps text about 3–5 s behind the speaker. `base` on CPU runs about 10 s behind, so the popup warns you.
- **WebGPU:** `base` is expected to run well under a second per pass. That's unmeasured here (no GPU); run the bench on your machine to see.

How to read it:
- **Latency / chunk** is the time from a chunk being cut to its text being ready. Chunks are 2–10 s of speech, so RTF (latency ÷ audio length) below 1.0 means it keeps up with real time.
- **WER** is corpus-level word error rate after lowercasing and stripping punctuation. The French clips are 19th-century literature read aloud (archaic words and names), which is harder than movie dialogue.
- **WebGPU** numbers need a real GPU, so the WebGPU path is implemented and tested for fallback but not yet benchmarked. To fill in that row on your laptop:

  ```bash
  npm run bench -- --headed --browser="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"   # macOS, Brave
  npm run bench -- --headed --browser="C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"   # Windows, Brave
  npm run bench -- --headed --channel=chrome   # Google Chrome
  ```

## Tests

```bash
npx playwright install chromium   # once, before the e2e tests or the bench
npm test                     # unit tests: streamer, scheduler, classifier, buffer, SRT, CSV, WER, layout, tokenizer, manifest
npm run test:e2e             # headless Chromium: real tab capture, playback, start/stop/restart, tab close
npm run test:e2e:transcribe  # headless Chromium: plays EN + FR speech in a tab → captions, translation, click-to-save, SRT/CSV export
npm run test:e2e:stream      # headless Chromium: 22 s of non-stop speech → text while it's spoken, no lost audio or words, fast word lookups
```

The end-to-end tests load the unpacked extension in Chromium and drive real `chrome.tabCapture` (the `--allowlisted-extension-id` switch stands in for the toolbar click), so they exercise the same code path as a user pressing Start.

## Known limitations

- **CPU speed.** Without WebGPU, Whisper runs single-threaded WASM (see the benchmark: use `tiny` on CPU). Multi-threaded WASM needs cross-origin isolation (COOP/COEP), and with that enabled Chrome refuses `getUserMedia` for tab capture in the offscreen document. Use `tiny` on slower machines.
- **Lag on CPU.** Text runs about one Whisper pass behind the speaker: about 3–5 s with `tiny` on CPU. WebGPU should bring this under a second (unmeasured here).
- **Live-mode SRT times are relative to when you pressed Start.** Pausing or seeking the video shifts them. In ahead mode captions carry video time.
- **Music and noisy scenes.** The speech/pause classifier is energy-based, so it can't tell singing from dialogue. The hallucination filter catches the worst output; a model-based VAD (Silero) is on the roadmap.
- **Native video fullscreen.** When a site fullscreens the `<video>` element itself (instead of its player container), the browser renders nothing on top of it, so subtitles hide until you exit fullscreen.
- **DRM.** Tab capture works on most players, but some DRM-protected streams deliver silent audio to capture APIs. Ahead mode doesn't work on DRM streams and never bypasses DRM.
- **Restricted pages.** Chrome doesn't allow capturing `chrome://` pages or the Chrome Web Store.
- **Word translations are context-free.** A clicked word is translated on its own, so idioms and elisions (*l'*, *qu'*) can come out literal.

## Roadmap

- **More languages**: Spanish, German, Italian, Japanese. Whisper already supports them; each needs a translation model and an entry in `languages.js`.
- **Speaker-aware subtitles**: color lines by speaker using lightweight on-device diarization.
- **Pronunciation score**: repeat a saved sentence into the mic and get a score from comparing your Whisper transcript and timing with the original.
- **Silero VAD** to replace the energy VAD for music-heavy scenes.
- **A CPU streaming engine** (Vosk/Kaldi WASM, French model about 40 MB) for machines without WebGPU: partial text in about 200 ms, at lower accuracy.

## Project layout

```
extension/          the unpacked extension (load this folder)
  manifest.json
  popup.*           settings, Start/Stop, exports
  background.js     service worker: routing, transcript store
  hook.js           main-world hook that copies MSE segments (ahead mode)
  ahead/            fMP4 parsing, PCM helpers, ahead planner and capture (pure, unit-tested)
  offscreen.*       capture, playback, rolling buffer, scheduler loop
  worklet.js        AudioWorklet: 16 kHz mono frames
  inference-*.js    worker that runs Whisper and OPUS-MT off the audio thread, and its RPC client
  transcriber.js    Whisper pipeline (WebGPU → WASM fallback, warm-up, segment timestamps)
  translator.js     OPUS-MT pipeline
  ml-env.js         transformers.js environment (local wasm paths, browser cache)
  models.js         model ids, backend config, output-length cap
  languages.js      language config (add a language here)
  text.js           transcript cleanup (hallucination and repeat guards)
  srt.js, vocab.js  SRT and Anki CSV export
  content.js        loader; content/ holds the overlay module, layout and tokenizer
  content.css       overlay styles (inside the Shadow DOM)
  audio/            streamer (LocalAgreement-2), scheduler, classifier, buffer, levels (pure, unit-tested)
  icons/
  lib/              transformers.js + ONNX runtime (copied by npm install)
bench/              latency + WER benchmark, clips, results
test/               unit tests, e2e tests, fixtures
scripts/copy-lib.mjs
```

## Credits

- [Whisper](https://github.com/openai/whisper) (OpenAI) via [onnx-community](https://huggingface.co/onnx-community) ONNX exports.
- [OPUS-MT](https://github.com/Helsinki-NLP/Opus-MT) translation models (Helsinki-NLP) via [Xenova](https://huggingface.co/Xenova).
- [transformers.js](https://github.com/huggingface/transformers.js) and [ONNX Runtime Web](https://onnxruntime.ai/).
- Test and benchmark audio: [LibriSpeech](https://www.openslr.org/12) and [Multilingual LibriSpeech](https://www.openslr.org/94), both CC BY 4.0.

## License

MIT
