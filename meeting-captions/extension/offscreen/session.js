import { encodeBlock, SAMPLE_RATE } from "./audio.js";
import { cleanLanguage, cleanLine } from "../lib/safety.js";
import { sameLanguage } from "../lib/languages.js";

const BLOCK_SECONDS = 0.05;
const MAX_HELD_BLOCKS = 30 / BLOCK_SECONDS; // keep up to 30 s of audio while reconnecting
const STALL_SECONDS = 10; // this much unsent audio means the connection is dead
const RETRY_DELAYS_MS = [0, 500, 1000, 2000, 4000, 8000, 10_000, 10_000, 10_000, 10_000];

/**
 * Feeds audio to one provider at a time, survives dropped connections, and
 * turns provider results into the events the UI and transcript store use.
 */
export class CaptionSession {
  constructor({ settings, Provider, translator, emit, onFatal, retryDelays = RETRY_DELAYS_MS }) {
    Object.assign(this, { settings, Provider, translator, emit, onFatal, retryDelays });
    this.channels = settings.includeMic ? 2 : 1;
    this.target = settings.targetLanguage;
    this.held = [];
    this.nextBlock = 0;
    this.dropped = 0;
    this.epoch = 0;
    this.offset = 0;
    this.ready = false;
    this.stopped = false;
    this.work = Promise.resolve();
  }

  start() {
    return this.#enqueue(async () => {
      this.#createProvider();
      await this.#connect();
    });
  }

  push(block) {
    if (this.stopped) return;
    this.held.push({ ...block, index: this.nextBlock++ });
    if (this.ready) this.#drain();
    else if (this.held.length > MAX_HELD_BLOCKS) {
      this.held.shift();
      this.dropped++;
    }
  }

  setTarget(target) {
    return this.#enqueue(async () => {
      if (target === this.target) return;
      this.target = target;
      // A provider that translates has the language fixed for the whole stream.
      if (!this.translator && this.Provider.translates) await this.#restart();
    });
  }

  setChannels(channels) {
    return this.#enqueue(async () => {
      if (channels === this.channels) return;
      // Restart first: stop() still has audio in the old layout to finish.
      await this.#restart(() => (this.channels = channels));
    });
  }

  async stop() {
    this.stopped = true;
    this.wake?.();
    if (!this.ready) {
      // Still connecting, possibly to a service that never answers, so there is nothing to wait for.
      this.provider?.close();
      return;
    }
    await this.#enqueue(async () => {
      this.ready = false;
      await this.provider?.stop();
      this.provider = null;
    });
  }

  #enqueue(task) {
    const run = this.work.then(task);
    this.work = run.catch(() => {});
    return run;
  }

  #createProvider() {
    const { settings, channels } = this;
    const own = (handler) => (value) => {
      if (this.provider === provider) handler(value);
    };
    const provider = new this.Provider(
      { settings, channels, sampleRate: SAMPLE_RATE, targetLanguage: this.translator ? "" : this.target },
      {
        onPartial: own((p) => this.emit({ type: "partial", ...this.#label(p), text: cleanLine(p.text), language: cleanLanguage(p.language) })),
        onFinal: own((f) => this.#final(f)),
        onTranslation: own((t) => this.#providerTranslation(t)),
        onGap: own(({ id, start, end, reason }) => this.#gap(`gap-${this.epoch}-${id}`, start + this.offset, end + this.offset, reason)),
        onClose: own(({ reason }) => this.#lost(reason)),
        onStatus: own((message) => this.emit({ type: "status", status: "connecting", message })),
        onLanguage: own(({ channel, language, state }) => this.emit({ type: "language", ...this.#label({ channel, speaker: null }), language: cleanLanguage(language), state })),
      },
    );
    this.provider = provider;
  }

  async #connect() {
    const { fresh } = await this.provider.connect();
    if (fresh) {
      this.epoch++;
      this.offset = (this.held[0]?.index ?? this.nextBlock) * BLOCK_SECONDS;
    }
    if (this.dropped) {
      const seconds = Math.ceil(this.dropped * BLOCK_SECONDS);
      const end = (this.held[0]?.index ?? this.nextBlock) * BLOCK_SECONDS;
      this.#gap(`gap-${this.epoch}-${this.nextBlock}`, end - seconds, end, "the connection was down");
      this.dropped = 0;
    }
    this.ready = true;
    this.emit({ type: "status", status: "live" });
    this.#drain();
  }

  async #restart(change) {
    if (this.stopped) return;
    this.ready = false;
    this.emit({ type: "status", status: "reconnecting", message: "Applying the change…" });
    await this.provider.stop();
    change?.();
    this.#createProvider();
    await this.#retry();
  }

  #lost(reason) {
    if (this.stopped) return;
    console.warn("Speech connection lost:", reason);
    this.ready = false;
    this.emit({ type: "status", status: "reconnecting", message: "Connection lost. Reconnecting…" });
    this.#enqueue(() => this.#retry());
  }

  async #retry() {
    let lastError;
    for (const delay of this.retryDelays) {
      if (this.stopped) return;
      await this.#pause(delay);
      if (this.stopped || this.ready) return;
      try {
        return await this.#connect();
      } catch (error) {
        lastError = error;
        if (error.fatal) break;
      }
    }
    this.onFatal(lastError);
  }

  /** Waits, unless stop() cuts it short. */
  #pause(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  #drain() {
    for (const block of this.held.splice(0)) this.provider.send(encodeBlock(block, this.channels));
    const stalled = STALL_SECONDS * SAMPLE_RATE * 2 * this.channels;
    // Right after a reconnect the held audio itself is a backlog, so allow for it.
    if (this.provider.backlog > stalled + MAX_HELD_BLOCKS * BLOCK_SECONDS * SAMPLE_RATE * 2 * this.channels) {
      this.provider.close();
      this.#lost("stalled");
    }
  }

  #gap(id, start, end, reason) {
    this.emit({ type: "final", utterance: { id, kind: "gap", text: `About ${Math.ceil(end - start)} s missing: ${reason}`, start, end } });
  }

  #label({ channel, speaker }) {
    const you = channel === 1;
    return { channel, speaker: you ? "You" : speaker === null ? "Meeting" : `Speaker ${speaker + 1}` };
  }

  #final(result) {
    const text = cleanLine(result.text);
    if (!text) return;
    const utterance = {
      id: `${this.epoch}-${result.id}`,
      ...this.#label(result),
      text,
      language: cleanLanguage(result.language),
      start: result.start + this.offset,
      end: result.end + this.offset,
    };
    this.emit({ type: "final", utterance });
    if (this.translator && this.target && (result.mixed || !sameLanguage(result.language, this.target))) {
      this.#translate(utterance, this.target);
    }
  }

  async #translate({ id, text, language: source }, language) {
    try {
      this.emit({ type: "translation", id, language, text: cleanLine(await this.translator.translate(text, language, source)) });
    } catch (error) {
      console.warn("Translation failed", error);
      this.emit({ type: "translation", id, language, error: error.forUser ?? "Translation failed" });
    }
  }

  #providerTranslation({ id, language, sourceLanguage, text, error }) {
    if (sameLanguage(sourceLanguage, language)) return;
    this.emit({ type: "translation", id: `${this.epoch}-${id}`, language: cleanLanguage(language), text: text && cleanLine(text), error });
  }
}
