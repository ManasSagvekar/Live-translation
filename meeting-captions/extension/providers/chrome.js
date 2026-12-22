// Chrome's speech recognition, running on this computer. It listens to an audio
// track, so the blocks from send() are played into a silent track for each channel.
import { baseLanguage, speechState } from "../lib/on-device.js";
import { languageName } from "../lib/languages.js";
import { ProviderError } from "./provider.js";

const LEAD_SECONDS = 0.1;
const CATCH_UP_SECONDS = 0.3;
const QUIET = 150 / 32767;
const MAX_QUICK_ENDS = 5;

export class ChromeProvider {
  static translates = false;

  constructor({ settings, channels, sampleRate }, handlers) {
    Object.assign(this, { channels, sampleRate, handlers, language: settings.speechLanguage });
    this.fed = 0; // seconds of audio received
    this.count = 0;
    this.closed = false;
  }

  async connect() {
    await this.checkLanguage(this.language);
    await this.openAudio();
    await Promise.all(this.listeners.map((listener) => this.listen(listener, this.language)));
    return { fresh: true };
  }

  /** Throws unless Chrome can recognise this language now. */
  async checkLanguage(language) {
    const state = await speechState(language);
    if (state === "available") return;
    const name = languageName(language);
    throw new ProviderError(
      state === "unavailable"
        ? `Chrome cannot recognise ${name} on this computer. Update Chrome, or choose another speech service.`
        : `${name} speech is not downloaded yet. Press Start captions to download it.`,
      { fatal: true },
    );
  }

  async openAudio() {
    this.context = new AudioContext({ sampleRate: this.sampleRate });
    await this.context.resume();
    if (this.closed) throw new ProviderError("Stopped.", { fatal: true });
    this.listeners = Array.from({ length: this.channels }, (_, channel) => ({
      channel,
      output: this.context.createMediaStreamDestination(),
      language: null, // nothing is recognised until this is set
      playAt: 0,
      partial: "",
      began: null,
      quickEnds: 0,
    }));
    // Without a source, a track delivers nothing at all and Chrome would never start listening.
    const silence = new ConstantSourceNode(this.context, { offset: 0 });
    for (const { output } of this.listeners) silence.connect(output);
    silence.start();
  }

  /** Resolves once Chrome is listening in `language`. Chrome stops by itself now and then, so this starts it again. */
  listen(listener, language) {
    const recognition = new SpeechRecognition();
    Object.assign(recognition, { lang: language, continuous: true, interimResults: true, processLocally: true });
    Object.assign(listener, { recognition, language });
    const current = () => listener.recognition === recognition && !this.closed;
    const startedAt = performance.now();
    let problem = null;
    return new Promise((resolve, reject) => {
      recognition.onstart = resolve;
      recognition.onresult = (event) => current() && this.#results(listener, event);
      recognition.onerror = ({ error }) => (problem = error);
      recognition.onend = () => {
        if (listener.recognition !== recognition) return resolve(); // replaced by another language
        this.finish(listener); // Chrome may end without confirming the last words
        listener.ended?.();
        if (this.closed) return resolve();
        listener.quickEnds = performance.now() - startedAt < 1000 ? listener.quickEnds + 1 : 0;
        if (listener.quickEnds < MAX_QUICK_ENDS) return this.listen(listener, language).then(resolve, reject);
        const error = new ProviderError(`Chrome's speech recognition stopped${problem ? `: ${problem}` : ""}.`);
        reject(error);
        this.close();
        this.handlers.onClose({ reason: error.message });
      };
      recognition.start(listener.output.stream.getAudioTracks()[0]);
    });
  }

  /** Stops recognising this channel at once, without its unfinished words. */
  silence(listener) {
    const { recognition } = listener;
    Object.assign(listener, { recognition: null, language: null, partial: "", began: null, playAt: 0 });
    recognition?.abort();
    this.handlers.onPartial({ channel: listener.channel, text: "", language: null, speaker: null });
  }

  #results(listener, { results, resultIndex }) {
    let partial = "";
    for (let i = resultIndex; i < results.length; i++) {
      const text = results[i][0].transcript;
      if (results[i].isFinal) {
        listener.partial = text;
        this.finish(listener);
      } else partial += text;
    }
    partial = partial.trim();
    if (!partial) return;
    listener.began ??= Math.max(0, this.fed - 0.5); // the first words arrive about this late
    listener.partial = partial;
    this.handlers.onPartial({ channel: listener.channel, text: partial, language: baseLanguage(listener.language), speaker: null });
  }

  finish(listener) {
    const text = listener.partial.trim();
    const start = listener.began ?? Math.max(0, this.fed - 1);
    listener.partial = "";
    listener.began = null;
    if (!text || !listener.language) return;
    this.deliver(listener, {
      id: `${listener.channel}-${this.count++}`,
      channel: listener.channel,
      text: text[0].toUpperCase() + text.slice(1),
      language: baseLanguage(listener.language),
      speaker: null,
      start,
      end: Math.max(start, this.fed),
    });
  }

  /** Where a finished caption goes. Replaced where captions must wait. */
  deliver(listener, final) {
    this.handlers.onFinal(final);
  }

  send(buffer) {
    const samples = new Int16Array(buffer);
    const frames = samples.length / this.channels;
    const at = this.fed;
    this.fed += frames / this.sampleRate;
    for (const listener of this.listeners ?? []) {
      const block = new Float32Array(frames);
      for (let i = 0; i < frames; i++) block[i] = samples[i * this.channels + listener.channel] / 0x8000;
      this.take(listener, block, at);
    }
  }

  /** One block of one channel, received at `at` seconds. */
  take(listener, block) {
    if (listener.language) this.play(listener, block);
  }

  /** Plays a block into the channel's track, right after the previous one. */
  play(listener, block) {
    const now = this.context.currentTime;
    // Audio held while starting up would leave captions late for good, so skip silence to catch up.
    if (listener.playAt - now > CATCH_UP_SECONDS && block.every((s) => Math.abs(s) < QUIET)) return;
    if (listener.playAt < now) listener.playAt = now + LEAD_SECONDS;
    const buffer = this.context.createBuffer(1, block.length, this.sampleRate);
    buffer.copyToChannel(block, 0);
    const source = new AudioBufferSourceNode(this.context, { buffer });
    source.connect(listener.output);
    source.start(listener.playAt);
    listener.playAt += block.length / this.sampleRate;
  }

  get backlog() {
    return 0; // nothing leaves this computer, so there is no connection to stall
  }

  async stop() {
    if (this.closed || !this.listeners) return this.close();
    const unplayed = Math.min(2, Math.max(0, ...this.listeners.map((l) => l.playAt - this.context.currentTime)));
    await new Promise((resolve) => setTimeout(resolve, unplayed * 1000 + 100));
    this.closed = true;
    const active = this.listeners.filter((listener) => listener.recognition);
    const ended = active.map((listener) => new Promise((resolve) => (listener.ended = resolve)));
    for (const { recognition } of active) recognition.stop();
    await Promise.race([Promise.all(ended), new Promise((resolve) => setTimeout(resolve, 2500))]);
    for (const listener of this.listeners) this.finish(listener);
    this.close();
  }

  close() {
    this.closed = true;
    for (const { recognition } of this.listeners ?? []) {
      if (!recognition) continue;
      recognition.onresult = recognition.onend = recognition.onerror = null;
      recognition.abort();
    }
    this.listeners = null;
    this.context?.close().catch(() => {});
    this.context = null;
  }
}
