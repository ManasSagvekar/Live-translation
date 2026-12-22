// Whisper needs whole stretches of speech, so this cuts the audio where people pause.
const STEP_SECONDS = 0.05;
const BEFORE = 6; // steps kept from before the speech was noticed, so first sounds are not lost
const PAUSE = 12; // this many quiet steps end a sentence
const SHORTEST = 5; // fewer loud steps than this is a click or a cough
const LONGEST = 240; // 12 s; a longer wait would make captions too late
const LOUDER = 3; // how far above the background speech must be
const FLOOR = 0.0015;
const CEILING = 0.02; // steady loud sound must not teach it that speech is background

export class Segmenter {
  constructor() {
    this.background = FLOOR;
    this.step = 0;
    this.recent = [];
    this.current = null;
  }

  /** Takes one 50 ms block of Float32 samples. Returns a finished { audio, start, end }, or null. */
  push(samples) {
    this.step++;
    const level = Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
    const loud = level > Math.max(FLOOR, this.background * LOUDER);
    if (!loud) this.background = Math.min(CEILING, this.background * 0.95 + level * 0.05);
    else this.background = Math.min(CEILING, this.background * 1.002);

    if (!this.current) {
      this.recent.push(samples);
      if (this.recent.length > BEFORE) this.recent.shift();
      if (loud) {
        this.current = { blocks: this.recent, levels: this.recent.map(() => 0), first: this.step - this.recent.length, loud: 1, quiet: 0 };
        this.recent = [];
      }
      return null;
    }
    const { current } = this;
    current.blocks.push(samples);
    current.levels.push(level);
    if (loud) {
      current.loud++;
      current.quiet = 0;
    } else current.quiet++;
    if (current.quiet >= PAUSE) return this.flush();
    if (current.blocks.length >= LONGEST) return this.#split();
    return null;
  }

  /** The speech so far, for a preview. Null when nobody is talking. */
  preview() {
    return this.current && this.current.loud >= SHORTEST ? join(this.current.blocks) : null;
  }

  /** When the speech so far began, in seconds. Null when nobody is talking. */
  get started() {
    return this.current ? this.current.first * STEP_SECONDS : null;
  }

  /** Ends the current stretch now. */
  flush() {
    const { current } = this;
    this.current = null;
    if (!current || current.loud < SHORTEST) return null;
    return this.#segment(current.blocks, current.first);
  }

  /** Nobody paused, so cut at the quietest moment in the last few seconds. */
  #split() {
    const { blocks, levels, first } = this.current;
    let cut = Math.floor(LONGEST * 0.7);
    for (let i = cut; i < levels.length; i++) if (levels[i] < levels[cut]) cut = i;
    const rest = blocks.slice(cut);
    this.current = { blocks: rest, levels: levels.slice(cut), first: first + cut, loud: rest.length, quiet: 0 };
    return this.#segment(blocks.slice(0, cut), first);
  }

  #segment(blocks, first) {
    return { audio: join(blocks), start: first * STEP_SECONDS, end: (first + blocks.length) * STEP_SECONDS };
  }
}

function join(blocks) {
  const audio = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const block of blocks) {
    audio.set(block, at);
    at += block.length;
  }
  return audio;
}
