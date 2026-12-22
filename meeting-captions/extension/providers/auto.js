// Detect automatically: a small Whisper model tells which language each sentence
// is in, and Chrome's recognition, which needs to be told, writes the captions.
// A caption is shown once the audio it started in has been checked, so a sentence
// heard in the wrong language is dropped and heard again in the right one instead
// of being shown as nonsense.
import { ChromeProvider } from "./chrome.js";
import { ProviderError } from "./provider.js";
import { Segmenter } from "./segmenter.js";
import { WhisperEngine } from "../lib/whisper-engine.js";
import { SPOKEN_LANGUAGES } from "../lib/languages.js";
import { baseLanguage, speechState, speechVariant } from "../lib/on-device.js";

const SURE = 0.8; // this sure, one sentence is enough to change language; otherwise two in a row
const FIRST_GUESS = 0.5; // the first language may be less certain, as nothing better is known yet
const SHORTEST = 1.2; // seconds: shorter sentences ("yes", "okay") are too short to judge
const FIRST_LOOK = 2.5; // seconds of speech before the first guess, so captions start sooner
const HISTORY = 30; // seconds of audio kept, so a sentence can be heard again
const REPLAY_BEFORE = 0.3; // seconds replayed before the sentence, as its first sound may start early
const WAIT_MS = 10_000; // longest a caption waits for its check
const MOST_WAITING = 3; // sentences waiting to be checked; beyond this the checks cannot keep up
// For finding problems: set localStorage "captions-debug" to anything to log each decision.
const log = globalThis.localStorage?.getItem("captions-debug") ? (...args) => console.log("[detect]", ...args) : () => {};

export class AutoProvider extends ChromeProvider {
  static Engine = WhisperEngine; // replaced in tests

  constructor(options, handlers) {
    super(options, handlers);
    this.channelState = Array.from({ length: options.channels }, () => ({
      segmenter: new Segmenter(),
      history: [], // { at, block }
      held: [], // captions waiting for their check
      checkedUntil: 0, // seconds of audio known to be in the language listened in
      doubt: null, // { language, start }: one unsure sentence in another language
      blocked: null, // a language that was heard but cannot be captioned
      looked: false, // whether the current sentence had its early look
      told: "", // the last language state sent to the page
    }));
    this.jobs = [];
    this.working = null;
  }

  async connect() {
    if ((await speechState("en-US")) === "unavailable") {
      throw new ProviderError("Chrome cannot recognise speech on this computer. Update Chrome, or choose another speech service.", { fatal: true });
    }
    this.engine = new this.constructor.Engine();
    try {
      await this.engine.load("base", ({ loaded, total }) =>
        this.handlers.onStatus?.(
          loaded < total
            ? `Downloading language detection: ${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB (once only)`
            : "Preparing language detection…",
        ));
    } catch (error) {
      this.close();
      throw new ProviderError(
        `Detect automatically could not start: ${error.message} Choose the spoken language instead.`,
        { fatal: true },
      );
    }
    if (this.closed) throw new ProviderError("Stopped.", { fatal: true });
    await this.openAudio();
    for (const listener of this.listeners) this.#tell(listener, { language: null, state: "listening" });
    return { fresh: true };
  }

  take(listener, block, at) {
    const state = this.channelState[listener.channel];
    state.history.push({ at, block });
    while (state.history.length && state.history[0].at < at - HISTORY) state.history.shift();
    if (listener.language && !listener.switching) this.play(listener, block);

    const segment = state.segmenter.push(block);
    if (segment) {
      state.looked = false;
      this.#queue(listener, segment);
    } else if (!listener.language && !state.looked && state.segmenter.preview()?.length >= FIRST_LOOK * this.sampleRate) {
      // Nothing is known yet, so look before the sentence ends.
      state.looked = true;
      this.#queue(listener, { audio: state.segmenter.preview(), start: state.segmenter.started, end: at, early: true });
    }
    if (state.held.length && performance.now() - state.held[0].heldAt > WAIT_MS) this.#release(listener);
  }

  deliver(listener, final) {
    const state = this.channelState[listener.channel];
    // A caption that started in checked audio is shown at once. Chrome often confirms words after their check.
    const trusted = !state.doubt && final.start < state.checkedUntil;
    log(`caption (${final.language}) ${state.blocked ? "dropped" : trusted ? "shown" : "held"}: ${final.text}`);
    if (state.blocked) return; // heard in a language that is not the one spoken
    if (trusted) this.handlers.onFinal(final);
    else state.held.push({ final, heldAt: performance.now() });
  }

  #queue(listener, segment) {
    this.jobs.push({ listener, ...segment });
    while (this.jobs.length > MOST_WAITING) this.#release(this.jobs.shift().listener); // too slow to check them all
    this.#work();
  }

  #work() {
    if (this.working || !this.engine) return;
    const job = this.jobs.shift();
    if (!job) return;
    this.working = this.engine
      .detect(job.audio, SPOKEN_LANGUAGES)
      .then((verdict) => this.#decide(job, verdict))
      .catch((error) => {
        if (!this.engine) return; // stopped on purpose
        this.close();
        this.handlers.onClose({ reason: `Language detection stopped: ${error.message}` });
      })
      .finally(() => {
        this.working = null;
        this.#work();
      });
  }

  async #decide({ listener, start, end }, { language, sure, speech }) {
    if (this.closed) return;
    const state = this.channelState[listener.channel];
    const current = listener.language && baseLanguage(listener.language);
    log(`sentence ${start.toFixed(1)}-${end.toFixed(1)} s: ${language} (${Math.round(sure * 100)}% sure, speech: ${speech}), listening in ${current}`);
    if (!speech || (current && end - start < SHORTEST)) return this.#checked(listener, end);
    if (language === current) {
      state.doubt = null;
      if (state.blocked) {
        state.blocked = null;
        this.#tell(listener, { language, state: "ready" });
      }
      return this.#checked(listener, end);
    }
    const agreed = state.doubt?.language === language;
    if (!agreed && sure < (current ? SURE : FIRST_GUESS)) {
      // Unsure: keep this sentence's captions back until the next sentence settles it.
      if (state.doubt) this.#release(listener);
      state.doubt = { language, start };
      return;
    }
    const from = agreed ? state.doubt.start : start;
    state.doubt = null;
    await this.#change(listener, language, from);
  }

  /** Switches the channel to `language`, and plays it everything since `from` again. */
  async #change(listener, language, from) {
    const state = this.channelState[listener.channel];
    log(`change to ${language}, replaying from ${from.toFixed(1)} s, dropping ${state.held.length} held`);
    state.held = []; // captions in the wrong language
    const variant = speechVariant(language);
    const ready = variant && (await speechState(variant)) === "available";
    if (this.closed) return;
    if (!ready) {
      state.blocked = language;
      this.silence(listener);
      this.#tell(listener, { language, state: variant && (await speechState(variant)) !== "unavailable" ? "download" : "unsupported" });
      return;
    }
    state.blocked = null;
    listener.switching = true;
    this.silence(listener);
    try {
      await this.listen(listener, variant);
    } finally {
      listener.switching = false;
    }
    if (this.closed) return;
    this.#tell(listener, { language, state: "ready" });
    const replay = state.history.filter(({ at }) => at >= from - REPLAY_BEFORE);
    for (const { block } of replay) this.play(listener, block);
    // What is heard again is known to be in this language. Chrome hears it while the next
    // `seconds` of audio arrive, so captions starting by then need not wait.
    const seconds = replay.reduce((sum, { block }) => sum + block.length, 0) / this.sampleRate;
    log(`listening in ${variant}, replayed ${seconds.toFixed(1)} s`);
    state.checkedUntil = this.fed + seconds;
  }

  /** The audio up to `end` is in the language listened in: show the captions that started in it. */
  #checked(listener, end) {
    const state = this.channelState[listener.channel];
    state.checkedUntil = Math.max(state.checkedUntil, end);
    const ready = state.held.filter(({ final }) => final.start < state.checkedUntil);
    state.held = state.held.filter((h) => !ready.includes(h));
    for (const { final } of ready) this.handlers.onFinal(final);
  }

  /** Shows every waiting caption, checked or not. */
  #release(listener) {
    const state = this.channelState[listener.channel];
    if (!state) return;
    for (const { final } of state.held.splice(0)) this.handlers.onFinal(final);
  }

  #tell(listener, { language, state }) {
    const key = `${language}:${state}`;
    if (this.channelState[listener.channel].told === key) return;
    this.channelState[listener.channel].told = key;
    this.handlers.onLanguage?.({ channel: listener.channel, language, state });
  }

  async stop() {
    if (!this.listeners) return this.close();
    const pending = [...this.listeners];
    await super.stop();
    for (const listener of pending) this.#release(listener); // better shown unchecked than lost
  }

  close() {
    const { engine } = this;
    this.engine = null;
    this.jobs = [];
    engine?.close();
    super.close();
  }
}
