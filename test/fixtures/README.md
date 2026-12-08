# Test fixtures

- `tone.wav`: 3 s, 440 Hz sine, generated with ffmpeg.
- `speech-en.wav`: LibriSpeech (validation, clean), via `hf-internal-testing/librispeech_asr_dummy`. CC BY 4.0.
  Reference: "HE HAS GRAVE DOUBTS WHETHER SIR FREDERICK LEIGHTON'S WORK IS REALLY GREEK AFTER ALL AND CAN DISCOVER IN IT BUT LITTLE OF ROCKY ITHACA"
- `speech-fr.wav`: Multilingual LibriSpeech, French, `facebook/multilingual_librispeech` (1-hour split). CC BY 4.0.
  Reference: "il se trouva que sur tous essayée a pas un d'eux elle ne convenait plusieurs avaient la tête trop menue aucuns trop grosse aucuns même cornue"

Both speech clips are resampled to 16 kHz mono.
- `speech-en-long.wav`: `en-01` followed by `en-02` from the bench clips (LibriSpeech, CC BY 4.0), 22.4 s of continuous speech for the streaming test.
- `hls/`, `hls-audio/`: fMP4 HLS streams (muxed H.264+AAC, and audio-only AAC) built with ffmpeg from `speech-en-long.wav` over a test pattern, for the ahead-mode tests.
- `hls-page/hls.min.js`: hls.js 1.5.20 (Apache-2.0), vendored only as a test player.
