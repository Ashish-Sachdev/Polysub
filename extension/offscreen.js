import { computeRms } from './audio/levels.js';

let stream = null;
let playbackContext = null;
let processingContext = null;
let captureNode = null;

function send(message) {
  chrome.runtime.sendMessage({ ...message, target: 'background' }).catch(() => {});
}

async function start(streamId) {
  await stop();

  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false
  });

  // Tab capture mutes the tab; play the stream back so the user still hears it.
  playbackContext = new AudioContext();
  playbackContext.createMediaStreamSource(stream).connect(playbackContext.destination);

  processingContext = new AudioContext({ sampleRate: 16000 });
  await processingContext.audioWorklet.addModule('worklet.js');
  const source = processingContext.createMediaStreamSource(stream);
  captureNode = new AudioWorkletNode(processingContext, 'pcm-capture');
  const silent = processingContext.createGain();
  silent.gain.value = 0;
  source.connect(captureNode);
  captureNode.connect(silent);
  silent.connect(processingContext.destination);

  captureNode.port.onmessage = (event) => send({ type: 'levels', rms: computeRms(event.data) });
  stream.getAudioTracks()[0].addEventListener('ended', () => {
    send({ type: 'status', state: 'ended' });
    stop();
  });
  send({ type: 'status', state: 'capturing' });
}

async function stop() {
  if (captureNode) {
    captureNode.port.onmessage = null;
    captureNode.disconnect();
    captureNode = null;
  }
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (playbackContext) {
    await playbackContext.close();
    playbackContext = null;
  }
  if (processingContext) {
    await processingContext.close();
    processingContext = null;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false;

  if (message.type === 'start') {
    start(message.streamId).then(
      () => sendResponse({ ok: true }),
      (error) => {
        const text = String(error?.message || error);
        send({ type: 'status', state: 'error', message: text });
        sendResponse({ ok: false, error: text });
      }
    );
    return true;
  }

  if (message.type === 'stop') {
    stop().then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
