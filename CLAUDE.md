# PolySub

A Chrome/Brave MV3 extension: live, on-device subtitles for any tab's audio (Whisper + OPUS-MT through transformers.js), built for learning French from movies. Two modes:
- **Ahead mode** (preferred): on MSE streaming sites without DRM, a main-world hook copies the segments the player buffers ahead. Whisper transcribes them before playback, and each caption shows when `video.currentTime` reaches it, like YouTube.
- **Live mode** (fallback): tab capture and streaming Whisper (rolling buffer, LocalAgreement-2). It always trails the speaker by about one pass.

Read `docs/HANDOFF.md` first: it holds the current state, the decisions made so far with their reasons, known issues, and the next tasks.

## How work is done here

Follow `WORKFLOW.md`. The roles:
- **Opus** (manager) reads the code, makes every decision, writes briefs, verifies, and commits. It writes no product code.
- **DeepSeek Flash** (executor) implements a brief literally, using `omp`.
- **Fable** (advisor) makes the critical and costly design calls. When Fable is unavailable (out of usage credits has happened repeatedly), Opus decides and says so.
- **The user** approves pushes, merges and anything irreversible. Standing approval: commit and push to `main` of github.com/Ashish-Sachdev/Polysub.

Running Flash, from the repo root, with the brief written to the scratchpad (outside the repo):

```bash
OPENCODE_API_KEY=proxy-injected omp -p --model opencode-go/deepseek-v4.1-flash --auto-approve --max-time 30m @<brief-path> "Follow the attached brief." < /dev/null
```

- `OPENCODE_API_KEY=proxy-injected` is a placeholder; the real key is a network secret the proxy injects.
- For a fix in the same session, add `-c` and use "Follow the attached fix."
- Run it in the background and wait on it with a Monitor (`until ! pgrep -f "omp -p"; do sleep 5; done`).
- Flash often hits its time cap without a final report. Always verify by running the tests yourself.
- If `omp` is missing, run `npm i -g @oh-my-pi/pi-coding-agent@19.1.1`.

Briefs that worked well:
- Exact file list.
- Context with measured facts.
- Numbered steps down to function bodies.
- Unit-test expectations checked by hand against the algorithm before sending.
- A "Done when" with commands.
- "Never run git. Don't add dependencies. If a step doesn't match the code, stop and report it."

## Build and test

```bash
npm install                       # also copies transformers.js + the ORT wasm into extension/lib/ (gitignored)
npm test                          # 126 unit tests
npm run test:e2e                  # live capture smoke: start/stop, pushState survives, real navigation stops
npm run test:e2e:stream           # live streaming on 22 s of continuous speech (frames, WER, missing words)
npm run test:e2e:transcribe       # EN + FR captions, translation, click-to-save, SRT/CSV export
npm run test:e2e:language         # auto-detect EN/FR, mismatch warning
npm run test:e2e:ahead-capture    # MSE hook in a cross-origin iframe captures audio ahead
npm run test:e2e:ahead            # ahead mode end to end: captions ahead, WER, 99% sync, pause, seek
npm run bench                     # per-chunk latency + WER (add --browser=<path> for Brave/WebGPU)
```

- The e2e tests run real headless Chromium (Playwright, `channel: 'chromium'`). They drive tabCapture with `--allowlisted-extension-id`.
- The first run downloads the models from Hugging Face. The network allowlist needs huggingface.co, cas-bridge.xethub.hf.co, cdn-lfs.hf.co, cdn-lfs-us-1.hf.co and us.aws.cdn.hf.co.
- The WER thresholds are calibrated to whisper-tiny on CPU and vary from run to run; rerun once before suspecting a regression.

## Conventions

- Commits are authored as `Ashish Sachdev <160813468+Ashish-Sachdev@users.noreply.github.com>`, with a `Co-Authored-By: Claude …` trailer.
- Bump `version` in `extension/manifest.json` and `package.json` for every build the user installs; the popup header shows it.
- Ship builds by pushing to `main` AND send the zip of `extension/` (with `extension/lib`) after each version the user should test; the user wants both. `extension/lib` is not in git: the user runs `npm install` after pulling to rebuild it.
- Keep the README's measured numbers honest. Never claim a number that wasn't measured; WebGPU is still unmeasured here, because there's no GPU in the cloud container.
- Never bypass DRM, and never save or export media. Ahead mode only reads what the browser already downloads for playback, and only for transcription.
