// Input 0 is the meeting tab, input 1 is the microphone (optional).
// Posts 50 ms blocks of 16-bit mono PCM for each. The context runs at 16 kHz,
// so the browser has already resampled the audio.
const BLOCK = 800;

class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reset();
  }

  reset() {
    this.tab = new Int16Array(BLOCK);
    this.mic = new Int16Array(BLOCK);
    this.filled = 0;
  }

  process(inputs) {
    const frames = inputs[0][0]?.length ?? inputs[1][0]?.length ?? 128;
    for (let i = 0; i < frames; i++) {
      this.tab[this.filled] = sample(inputs[0], i);
      this.mic[this.filled] = sample(inputs[1], i);
      if (++this.filled === BLOCK) {
        this.port.postMessage({ tab: this.tab, mic: this.mic }, [this.tab.buffer, this.mic.buffer]);
        this.reset();
      }
    }
    return true;
  }
}

function sample(channels, i) {
  if (!channels?.length) return 0;
  let sum = 0;
  for (const channel of channels) sum += channel[i];
  const value = Math.max(-1, Math.min(1, sum / channels.length));
  return value < 0 ? value * 0x8000 : value * 0x7fff;
}

registerProcessor("pcm-tap", PcmTap);
