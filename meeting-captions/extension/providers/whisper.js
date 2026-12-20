// OpenAI's Whisper, running on this computer. It works on whole sentences, so
// captions arrive a little after each pause, with a preview when there is time.
import { WhisperEngine } from "../lib/whisper-engine.js";
import { ProviderError } from "./provider.js";
import { Segmenter } from "./segmenter.js";

const MAX_WAITING_SECONDS = 40;
const PREVIEW_EVERY_SECONDS = 2;

export class WhisperProvider {
  static translates = false;
  static Engine = WhisperEngine; // replaced in tests

  constructor({ settings, channels, sampleRate }, handlers) {
    Object.assign(this, { settings, channels, sampleRate, handlers });
    this.languages = settings.spokenLanguages;
    this.segmenters = Array.from({ length: channels }, () => new Segmenter());
    this.queue = [];
    this.count = 0;
    this.working = null;
    this.sincePreview = 0;
  }

  async connect() {
    this.engine = new this.constructor.Engine();
    try {
      await this.engine.load(this.settings.whisperModel);
    } catch (error) {
      this.close();
      throw new ProviderError(`Whisper could not start: ${error.message} Try downloading it again in Settings.`, { fatal: true });
    }
    return { fresh: true };
  }

  send(buffer) {
    const samples = new Int16Array(buffer);
    const frames = samples.length / this.channels;
    this.segmenters.forEach((segmenter, channel) => {
      const block = new Float32Array(frames);
      for (let i = 0; i < frames; i++) block[i] = samples[i * this.channels + channel] / 0x8000;
      this.#add(channel, segmenter.push(block));
    });
    this.sincePreview += frames / this.sampleRate;
    this.#work();
  }

  #add(channel, segment) {
    if (!segment) return;
    this.queue.push({ channel, ...segment });
    // Better to miss a sentence, and say so, than to fall further and further behind.
    const waiting = this.queue.reduce((sum, s) => sum + s.end - s.start, 0);
    if (waiting > MAX_WAITING_SECONDS) {
      const { start, end } = this.queue.shift();
      this.handlers.onGap({ id: `slow-${this.count++}`, start, end, reason: "this computer could not keep up" });
    }
  }

  #work() {
    if (this.working || !this.engine) return;
    const segment = this.queue.shift();
    const task = segment ? this.#transcribe(segment) : this.#preview();
    if (!task) return;
    this.working = task
      .catch((error) => {
        if (!this.engine) return; // stopped on purpose
        this.close();
        this.handlers.onClose({ reason: error.message });
      })
      .finally(() => {
        this.working = null;
        this.#work();
      });
  }

  async #transcribe({ channel, audio, start, end }) {
    const { text, language } = await this.engine.transcribe(audio, this.languages);
    if (!this.engine) return;
    if (/[\p{L}\p{N}]/u.test(text)) this.handlers.onFinal({ id: `${channel}-${this.count++}`, channel, text, language, speaker: null, start, end });
    else this.handlers.onPartial({ channel, text: "", language, speaker: null });
  }

  #preview() {
    if (this.sincePreview < PREVIEW_EVERY_SECONDS) return null;
    const channel = this.segmenters.findIndex((s) => s.preview());
    if (channel < 0) return null;
    this.sincePreview = 0;
    return (async () => {
      const { text, language } = await this.engine.transcribe(this.segmenters[channel].preview(), this.languages);
      if (this.engine && /[\p{L}\p{N}]/u.test(text)) this.handlers.onPartial({ channel, text, language, speaker: null });
    })();
  }

  get backlog() {
    return 0; // nothing leaves this computer, so there is no connection to stall
  }

  async stop() {
    if (!this.engine) return;
    this.segmenters.forEach((segmenter, channel) => this.#add(channel, segmenter.flush()));
    this.sincePreview = -Infinity;
    const deadline = Date.now() + 20_000;
    this.#work();
    while (this.working && this.engine && Date.now() < deadline) {
      await Promise.race([this.working, new Promise((resolve) => setTimeout(resolve, deadline - Date.now()))]);
    }
    this.close();
  }

  /** Also ends a connect() that is still loading. */
  close() {
    const { engine } = this;
    this.engine = null;
    this.queue = [];
    engine?.close();
  }
}
