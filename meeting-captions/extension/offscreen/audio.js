export const SAMPLE_RATE = 16000;

/** Captures the meeting tab (and optionally the mic) and emits 16 kHz PCM blocks. */
export class AudioCapture {
  constructor({ onBlock, onEnded }) {
    this.onBlock = onBlock;
    this.onEnded = onEnded;
  }

  async start(streamId) {
    this.tabStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: false,
    });
    await this.attach(this.tabStream, { play: true });
  }

  /** `play`: an extension that captures a tab mutes it, so the sound has to be played back. */
  async attach(stream, { play }) {
    this.tabStream = stream;
    this.tabStream.getAudioTracks()[0].addEventListener("ended", () => this.onEnded());

    if (play) {
      // At the device's own rate, so the meeting still sounds normal. Only the copy for captions is 16 kHz.
      this.playback = new AudioContext({ latencyHint: "interactive" });
      this.playback.createMediaStreamSource(this.tabStream).connect(this.playback.destination);
    }

    this.tapContext = new AudioContext({ sampleRate: SAMPLE_RATE });
    await this.tapContext.audioWorklet.addModule(new URL("pcm-worklet.js", import.meta.url));
    this.tap = new AudioWorkletNode(this.tapContext, "pcm-tap", { numberOfInputs: 2, numberOfOutputs: 1 });
    this.tap.port.onmessage = ({ data }) => this.onBlock(data);
    this.tapContext.createMediaStreamSource(this.tabStream).connect(this.tap, 0, 0);
    // The worklet writes nothing to its output, so this is silent. It only keeps the node running.
    this.tap.connect(this.tapContext.destination);

    await Promise.all([this.playback?.resume(), this.tapContext.resume()]);
  }

  async enableMic() {
    if (this.micStream) return;
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.micSource = this.tapContext.createMediaStreamSource(this.micStream);
    this.micSource.connect(this.tap, 0, 1);
  }

  /** Releases the device too, so the browser's recording indicator goes off. */
  disableMic() {
    this.micSource?.disconnect();
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.micSource = this.micStream = null;
  }

  async stop() {
    this.disableMic();
    this.tabStream?.getTracks().forEach((track) => track.stop());
    await Promise.allSettled([this.playback?.close(), this.tapContext?.close()]);
  }
}

/** Mono tab audio, or tab and mic interleaved as two channels. */
export function encodeBlock({ tab, mic }, channels) {
  if (channels === 1) return tab.buffer;
  const out = new Int16Array(tab.length * 2);
  for (let i = 0; i < tab.length; i++) {
    out[2 * i] = tab[i];
    out[2 * i + 1] = mic[i];
  }
  return out.buffer;
}
