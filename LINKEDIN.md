# LinkedIn launch kit

## Post (draft)

> I wanted to learn French from French movies. The problem: half the sites I watch on have no subtitles.
>
> So I built **LinguaLens**, a Chrome extension that listens to whatever a tab is playing and puts live subtitles on the video, with the English translation underneath.
>
> The part I'm proudest of: **it runs 100% in the browser.** No API keys, no server, no audio leaving your machine. Whisper (speech recognition) runs locally on WebGPU, or on WebAssembly if there's no GPU, and OPUS-MT (translation) runs on WebAssembly.
>
> What it does:
> 🎬 Live subtitles over any video: original line large, translation small underneath
> 👆 Click any word → instant translation → Save it with the full sentence
> 🃏 Export your saved words straight into Anki
> 📝 Export the transcript as an .srt file
>
> Some things I learned building it:
> • Chrome's tab capture **mutes the tab.** You have to route the audio back to the speakers yourself, or the user watches a silent movie.
> • Whisper hallucinates on silence. Feed it two seconds of background music and it confidently writes "Thanks for watching!" A simple energy VAD that drops mostly-silent chunks fixed most of it.
> • Live captions can't wait for pauses. Podcasts have none, so LinguaLens re-transcribes a rolling buffer every second and commits a word only once two passes agree on it.
> • My first CPU build silently lost 60% of the audio: running Whisper on the same thread that received audio frames dropped every frame while it worked. Moving inference into a Worker took delivery from 89/224 frames to 224/225.
> • Manifest V3 forbids remote code, so the whole ML runtime (transformers.js + ONNX Runtime WASM) ships inside the extension.
>
> Numbers from my benchmark (10 LibriSpeech / Multilingual LibriSpeech clips, CPU only, no GPU):
> • whisper-tiny: ~2 s per chunk, 17% word error rate in English, keeps up in real time on a plain CPU
> • whisper-base: 8.9% WER in English, 48% in French (19th-century literature, so harder than movie dialogue)
> • The benchmark also caught a bug: Whisper looping "pour le dire, pour le dire…" 351 times. Fixed by capping output by chunk length.
>
> Next up: auto language detection, more languages, and a pronunciation score that compares your voice with the actor's.
>
> Code + benchmark: [link to repo]
>
> #MachineLearning #ChromeExtension #Whisper #WebGPU #LanguageLearning #JavaScript #OnDeviceAI

### Shorter alternative (if the long one feels like a blog post)

> Half the French movies I watch online have no subtitles, so I built a Chrome extension that makes them live, on my laptop. Whisper + translation running 100% in the browser (WebGPU when available): no server, no API key, no audio leaves the machine. Click any word to save it, export to Anki. 30-second demo below 👇 [link]

## 30-second demo video: shot list

Record at 1920×1080, 60 fps, browser zoomed to 110% so the text reads on a phone. Captions on the video itself are optional; the subtitles *are* the demo.

| # | Time | Shot | On screen | Notes |
|---|------|------|-----------|-------|
| 1 | 0:00–0:03 | **Hook.** A French film scene playing, no subtitles. | Text overlay: *"No subtitles. 🇫🇷"* | Pick a dialogue-heavy, slow scene (two people talking, little music). Public-domain or Creative Commons footage avoids takedowns. |
| 2 | 0:03–0:07 | Click the LinguaLens icon → Audio language **French** → **Start**. | Popup visible, cursor obvious. | Pre-download the model beforehand so there's no progress bar wait. Pre-select "Base". |
| 3 | 0:07–0:14 | **Payoff.** Subtitles fade in over the video: French line large, English underneath, two lines rolling. | Text overlay: *"Live. 100% on-device."* | Let 2–3 lines play. This is the money shot; don't cut early. |
| 4 | 0:14–0:19 | Pause the video, hover a word in the French line, click it → tooltip shows the translation → click **Save** → "Saved ✓". | Zoom/crop into the subtitle area (post-production zoom 150%). | Choose a word that's obviously useful (e.g. *"pourtant"* → *"however"*). |
| 5 | 0:19–0:24 | Open the popup → **Export vocab CSV (3)** → the file downloads → cut to Anki: *File → Import* → the cards appear with word, translation and sentence. | Text overlay: *"Straight into Anki."* | Save 2–3 words before recording so the deck isn't a single card. |
| 6 | 0:24–0:27 | Open `chrome://extensions` → LinguaLens → Inspect views: `offscreen.html` → Network tab while subtitles run: no requests (models served from cache). | Text overlay: *"No server. No API key. Nothing leaves your browser."* | This proves the privacy claim; keep it to 2 seconds. |
| 7 | 0:27–0:30 | End card: LinguaLens icon, name, one line, repo URL. | *"LinguaLens · open source · github.com/Ashish-Sachdev/lingualens"* | Hold 2 s so people can read the URL. |

**Audio:** keep the film's audio (it proves the subtitles are live); duck it 30% under the end card. No voiceover needed.

**Before recording, checklist:**
- [ ] Model and translation model already cached (start/stop once).
- [ ] Font size set to 32px in the popup so it reads on mobile.
- [ ] 2–3 words already saved; Anki open with an empty test deck.
- [ ] Notifications off, bookmarks bar hidden, a clean Chrome profile.
- [ ] The scene's first line starts within 2 s of pressing Start.
