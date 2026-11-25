<p align="center"><img src="extension/icons/icon-128.png" width="96" alt="LinguaLens icon"></p>

<h1 align="center">LinguaLens</h1>

<p align="center"><b>Live subtitles for any tab's audio, running 100% in your browser.</b><br>
Built for learning French from movies on sites that have no subtitles.</p>

---

## 🔒 100% on-device

**No API keys. No server. No audio ever leaves your browser.**

Speech recognition (OpenAI Whisper) and translation (MarianMT / OPUS-MT) run locally through [transformers.js](https://github.com/huggingface/transformers.js) and ONNX Runtime Web. Whisper uses your GPU via WebGPU when it's available and your CPU via WebAssembly otherwise; translation always runs on WebAssembly. The extension makes exactly one kind of network request: downloading the model weights from Hugging Face the first time you use a model. After that they are served from the browser cache, and LinguaLens works offline.

## What it does

Pick the audio language, press **Start**, and LinguaLens listens to whatever the current tab is playing and puts subtitles over the video:

```
            ┌──────────────────────────────────────┐
            │  Il se trouva que pas un d'eux       │   ← what was said (large)
            │  ne lui convenait.                   │
            │  It turned out none of them suited   │   ← translation (smaller, dimmer)
            │  her.                                │
            └──────────────────────────────────────┘
```

Click any word to see its translation, then **Save** it. At the end of the session, export your vocab to Anki and the transcript to an `.srt` file.

## Features

- **Live transcription of any tab**: streaming sites without subtitles, YouTube videos without captions, news streams, podcasts.
- **Learner mode**: the original line plus a translation underneath (FR→EN for French audio, EN→FR for English audio). Toggle the translation off when you want to test yourself.
- **Click-to-translate words** with a one-click **Save** that keeps the full sentence as context. The subtitles freeze while the word card is open, so the line you are studying doesn't scroll away.
- **Anki-ready vocab export** (`word, translation, sentence, date`, with Anki's `#columns` header so it imports with no setup).
- **SRT export** of the session's transcript, with timestamps relative to when you pressed Start.
- **Netflix-style overlay**: a semi-transparent pill over the largest video on the page, which follows resizes and goes fullscreen with the player. Up to two lines show at once, and each fades after 7 seconds. A Shadow DOM keeps page CSS from breaking it.
- **Survives autoplay**: keeps running when a site like YouTube moves to the next video in the same page, and stops cleanly when you navigate to a different page or close the tab.
- **Model choice**: Whisper tiny, base or small. Download progress shows in the popup and on the page.
- **Stays near real time**: an energy VAD cuts audio at natural pauses, and if transcription falls behind, the oldest chunk is dropped rather than letting subtitles drift.
- **You still hear the movie**: tab capture mutes the tab, so LinguaLens plays the audio back to you.
- **Guards against Whisper's failure modes**: mostly-silent chunks are dropped (no phantom "Thanks for watching!"), output length is capped per chunk, and phrases repeated 3+ times in a row are collapsed. A "No audio detected" hint appears if the tab goes silent.
- **Extensible languages**: v1 ships English and French; adding a language is one entry in [`extension/languages.js`](extension/languages.js) plus a translation model id.

## Install (developer mode)

Requirements: Chrome 116+ or another recent Chromium browser (Brave, Edge, Arc), and Node.js 18+.

```bash
git clone https://github.com/Ashish-Sachdev/lingualens.git
cd lingualens
npm install        # also copies transformers.js + the ONNX runtime into extension/lib/
```

1. Open `chrome://extensions` (`brave://extensions` in Brave, `edge://extensions` in Edge) and switch on **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Open a tab with a video, click the LinguaLens icon, pick **Audio language**, and press **Start**.

The first start downloads the models: whisper-base is about 80 MB on CPU (about 200 MB for the WebGPU variant), and the translation model is about 110 MB. Later starts load them from the browser cache.

**Brave:** works the same way. Shields don't apply to the extension's own pages. Check `brave://gpu` for "WebGPU: Hardware accelerated"; if it isn't, pick `tiny` in the popup.

## How it works

```mermaid
flowchart LR
  subgraph Tab["Video tab"]
    V["&lt;video&gt;"]
    C["content.js<br/>Shadow DOM overlay<br/>click-to-save words"]
  end
  subgraph Ext["Extension"]
    P["popup<br/>settings · Start/Stop · exports"]
    B["background.js<br/>service worker<br/>routing · transcript store"]
    subgraph O["offscreen document"]
      A1["AudioContext<br/>playback → speakers"]
      A2["AudioContext 16 kHz<br/>AudioWorklet frames"]
      VAD["energy VAD<br/>chunker"]
      Q["drop-oldest queue"]
      W["Whisper<br/>transformers.js"]
      T["OPUS-MT<br/>translation"]
    end
  end
  HF[("Hugging Face<br/>model weights<br/>(first run only)")]

  P -- "tabCapture streamId" --> B
  B -- "start + settings" --> O
  V -. "tab audio" .-> A1
  V -. "tab audio" .-> A2
  A2 --> VAD --> Q --> W --> T
  W -- "caption" --> B
  T -- "caption-translation" --> B
  B -- "chrome.tabs.sendMessage" --> C
  C -- "translate-word" --> B
  B -- "translate-word" --> O
  HF -. "cached" .-> W
  HF -. "cached" .-> T
```

1. **Popup.** On **Start**, the popup calls `chrome.tabCapture.getMediaStreamId()` (it needs the click's user gesture) and hands the id to the background service worker.
2. **Background.** It creates an [offscreen document](https://developer.chrome.com/docs/extensions/reference/api/offscreen) (`USER_MEDIA`, `AUDIO_PLAYBACK`), forwards the stream id and settings, and relays every caption to the right tab. Offscreen documents can't use `chrome.tabs`. Every message carries a `target` field, so each context handles only its own.
3. **Offscreen capture.** `getUserMedia({chromeMediaSource: 'tab'})` opens the stream. One `AudioContext` plays it back to the speakers; a second at 16 kHz feeds an `AudioWorklet` that posts 100 ms mono frames.
4. **Chunking.** An energy VAD with an adaptive noise floor and 200 ms of pre-roll emits a chunk after ≥400 ms of silence following ≥1.5 s of speech, or when the buffer reaches 10 s. Mostly-silent chunks are dropped, which is what keeps Whisper from hallucinating *"Thanks for watching!"* over music.
5. **Transcription.** Chunks go through a serial queue. If more than two are waiting, the oldest is dropped so subtitles stay near real time. Whisper runs on WebGPU (`encoder fp32`, `decoder q4`) and falls back to WASM (`q8`).
6. **Translation.** The caption is shown right away; its translation arrives a moment later as a follow-up message, so you never wait twice.
7. **Exports.** The background keeps the transcript in `chrome.storage.session` (it survives Stop, unlike the offscreen document). Saved words live in `chrome.storage.local`.

## Benchmarks

`npm run bench` feeds 10 short clips (5 English from LibriSpeech, 5 French from Multilingual LibriSpeech) through the same VAD chunker and bundled transformers.js the extension uses, and records per-chunk latency, real-time factor and word error rate. Raw results are in [`bench/results/`](bench/results/).

Measured on a 4-vCPU cloud Linux box with **no GPU** (headless Chromium, single-threaded WASM):

| Model | Device | Language | Mean latency / chunk | p90 latency | RTF | WER |
|---|---|---|---|---|---|---|
| whisper-tiny | wasm | EN | 1960 ms | 2124 ms | 0.616 | 17.0% |
| whisper-tiny | wasm | FR | 2107 ms | 2512 ms | 0.601 | 66.7% |
| whisper-base | wasm | EN | 3982 ms | 4481 ms | 1.263 | 8.9% |
| whisper-base | wasm | FR | 4198 ms | 4903 ms | 1.197 | 48.2% |

_webgpu skipped: no hardware WebGPU adapter (none, or software fallback only)._

Clips: 5 EN (LibriSpeech) + 5 FR (Multilingual LibriSpeech), 6–14 s each, chunked by the extension's VAD. Browser: chromium 158.0.8127.36 (headless). Run on 2026-11-25.

**Which model should I pick?**
- **No WebGPU (CPU only): use `tiny`.** It runs at ~0.6× real time, so it keeps up even with non-stop dialogue.
- **WebGPU available: use `base`** (the default). On CPU alone, `base` takes ~1.2× real time, so in long stretches of continuous speech LinguaLens drops the occasional chunk to stay in sync. WebGPU removes that bottleneck; run the bench on your machine to see by how much.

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
npm test                     # unit tests: VAD chunker, queue, SRT, CSV, WER, layout, tokenizer, manifest
npm run test:e2e             # headless Chromium: real tab capture, playback, start/stop/restart, tab close
npm run test:e2e:transcribe  # headless Chromium: plays EN + FR speech in a tab → captions, translation, click-to-save, SRT/CSV export
```

The end-to-end tests load the unpacked extension in Chromium and drive real `chrome.tabCapture` (the `--allowlisted-extension-id` switch stands in for the toolbar click), so they exercise the same code path as a user pressing Start.

## Known limitations

- **CPU speed.** Without WebGPU, Whisper runs single-threaded WASM (see the benchmark: use `tiny` on CPU). Multi-threaded WASM needs cross-origin isolation (COOP/COEP), and with that enabled Chrome refuses `getUserMedia` for tab capture in the offscreen document. Use `tiny` on slower machines.
- **Latency is chunk-based.** A subtitle appears after the speaker pauses (or after 10 s of non-stop speech), not word by word.
- **Music and noisy scenes.** The energy VAD can't tell singing or loud effects from dialogue; a model-based VAD (Silero) is on the roadmap.
- **Native video fullscreen.** When a site fullscreens the `<video>` element itself (instead of its player container), the browser renders nothing on top of it, so subtitles hide until you exit fullscreen.
- **DRM.** Tab capture works on most players, but some DRM-protected streams deliver silent audio to capture APIs.
- **Restricted pages.** Chrome doesn't allow capturing `chrome://` pages or the Chrome Web Store.
- **Word translations are context-free.** A clicked word is translated on its own, so idioms and elisions (*l'*, *qu'*) can come out literal.

## Roadmap

- **More languages**: Spanish, German, Italian, Japanese. Whisper already supports them; each needs a translation model and an entry in `languages.js`.
- **Auto language detection** from the first chunk, so you don't have to choose.
- **Speaker-aware subtitles**: color lines by speaker using lightweight on-device diarization.
- **Pronunciation score**: repeat a saved sentence into the mic and get a score from comparing your Whisper transcript and timing with the original.
- **Silero VAD** to replace the energy VAD for music-heavy scenes.
- **Streaming partial results** for lower perceived latency.

## Project layout

```
extension/          the unpacked extension (load this folder)
  manifest.json
  popup.*           settings, Start/Stop, exports
  background.js     service worker: routing, transcript store
  offscreen.*       capture, playback, VAD queue, model orchestration
  worklet.js        AudioWorklet: 16 kHz mono frames
  transcriber.js    Whisper pipeline (WebGPU → WASM fallback)
  translator.js     OPUS-MT pipeline
  ml-env.js         transformers.js environment (local wasm paths, browser cache)
  models.js         model ids, backend config, output-length cap
  languages.js      language config (add a language here)
  text.js           transcript cleanup (hallucination and repeat guards)
  srt.js, vocab.js  SRT and Anki CSV export
  content.js        loader; content/ holds the overlay module, layout and tokenizer
  content.css       overlay styles (inside the Shadow DOM)
  audio/            levels, VAD chunker, drop-oldest queue (pure, unit-tested)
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
