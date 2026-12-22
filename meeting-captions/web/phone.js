// Phones cannot share the sound of another app or tab, so on a phone captions come
// from the microphone, recognised by the phone's own speech service: Google on
// Android, Apple on iPhone. Unlike on a computer, that service may receive the audio.
import { ProviderError } from "./providers/provider.js";

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const MAX_QUICK_ENDS = 5;

// Regions matter to phone recognisers, so each language has the most widely used one.
export const PHONE_LANGUAGES = [
  "ar-SA", "bn-IN", "cmn-Hans-CN", "cs-CZ", "da-DK", "de-DE", "el-GR", "en-GB", "en-IN", "en-US", "es-ES", "es-US",
  "fa-IR", "fi-FI", "fil-PH", "fr-FR", "he-IL", "hi-IN", "hu-HU", "id-ID", "it-IT", "ja-JP", "ko-KR", "mr-IN", "ms-MY",
  "nb-NO", "nl-NL", "pl-PL", "pt-BR", "pt-PT", "ro-RO", "ru-RU", "sv-SE", "ta-IN", "te-IN", "th-TH", "tr-TR", "uk-UA",
  "ur-PK", "vi-VN",
];

export const phoneCanListen = () => Boolean(Recognition);

/** The phone language closest to this browser's own language. */
export function phoneLanguageFor(preferred = navigator.languages ?? []) {
  for (const wanted of preferred) {
    const exact = PHONE_LANGUAGES.find((code) => code.toLowerCase() === wanted.toLowerCase());
    const same = PHONE_LANGUAGES.find((code) => code.split("-")[0] === wanted.split("-")[0].toLowerCase());
    if (exact || same) return exact ?? same;
  }
  return "en-US";
}

let primed = null;

/**
 * Starts listening. Call it directly in the click on Start: phone browsers allow the
 * microphone only then, before anything else has been awaited.
 */
export function primePhone(language) {
  const recognition = new Recognition();
  Object.assign(recognition, { lang: language, continuous: true, interimResults: true });
  primed = { recognition, started: false, error: null };
  const mine = primed;
  recognition.addEventListener("start", () => (mine.started = true));
  recognition.addEventListener("error", ({ error }) => (mine.error ??= error));
  recognition.start();
}

function explain(error) {
  if (error === "not-allowed" || error === "service-not-allowed") {
    return "The microphone is not allowed. Allow it for this site in your browser's settings, then press Start captions again.";
  }
  if (error === "network") return "The phone's speech service could not be reached. Check the internet connection.";
  if (error === "language-not-supported") return "This phone cannot recognise that language. Choose another one.";
  return `The phone's speech recognition stopped: ${error}.`;
}

export class PhoneProvider {
  static translates = false;

  constructor({ settings }, handlers) {
    Object.assign(this, { handlers, language: settings.speechLanguage });
    this.count = 0;
    this.closed = false;
    this.partial = "";
    this.began = null;
    this.quickEnds = 0;
  }

  get seconds() {
    return (performance.now() - this.startedAt) / 1000;
  }

  connect() {
    const waiting = primed;
    primed = null;
    if (!waiting) return Promise.reject(new ProviderError("Press Start captions to begin.", { fatal: true }));
    const { recognition } = waiting;
    this.startedAt = performance.now();
    return new Promise((resolve, reject) => {
      const fail = (error) => {
        this.close();
        reject(new ProviderError(explain(error), { fatal: true }));
      };
      if (waiting.error && waiting.error !== "no-speech") return fail(waiting.error);
      this.#use(recognition, () => resolve({ fresh: true }), fail);
      if (waiting.started) resolve({ fresh: true });
    });
  }

  #use(recognition, onStart, onFail) {
    this.recognition = recognition;
    const startedAt = performance.now();
    let problem = null;
    recognition.onstart = onStart;
    recognition.onresult = (event) => this.#results(event);
    recognition.onerror = ({ error }) => {
      if (error === "no-speech" || error === "aborted") return;
      problem = error;
      if (["not-allowed", "service-not-allowed", "language-not-supported"].includes(error)) onFail(error);
    };
    // Phones end recognition after a pause or a minute, so start it again.
    recognition.onend = () => {
      this.#finish();
      this.ended?.();
      if (this.closed) return;
      this.quickEnds = performance.now() - startedAt < 1000 ? this.quickEnds + 1 : 0;
      if (this.quickEnds >= MAX_QUICK_ENDS) {
        this.close();
        this.handlers.onClose({ reason: explain(problem ?? "it ended") });
        return;
      }
      const again = new Recognition();
      Object.assign(again, { lang: this.language, continuous: true, interimResults: true });
      this.#use(again, () => {}, (error) => this.handlers.onClose({ reason: explain(error) }));
      again.start();
    };
  }

  #results({ results, resultIndex }) {
    let partial = "";
    for (let i = resultIndex; i < results.length; i++) {
      const text = results[i][0].transcript;
      if (results[i].isFinal) {
        this.partial = text;
        this.#finish();
      } else partial += text;
    }
    partial = partial.trim();
    if (!partial) return;
    this.began ??= Math.max(0, this.seconds - 0.5);
    this.partial = partial;
    this.handlers.onPartial({ channel: 0, text: partial, language: this.#base(), speaker: null });
  }

  #base() {
    return this.language.split("-")[0].replace("cmn", "zh").replace("fil", "tl").replace("nb", "no");
  }

  #finish() {
    const text = this.partial.trim();
    const start = this.began ?? Math.max(0, this.seconds - 1);
    this.partial = "";
    this.began = null;
    if (!text) return;
    this.handlers.onFinal({
      id: `phone-${this.count++}`,
      channel: 0,
      text: text[0].toUpperCase() + text.slice(1),
      language: this.#base(),
      speaker: null,
      start,
      end: Math.max(start, this.seconds),
    });
  }

  send() {} // the phone listens through its own microphone

  get backlog() {
    return 0;
  }

  async stop() {
    if (this.closed || !this.recognition) return this.close();
    this.closed = true;
    const ended = new Promise((resolve) => (this.ended = resolve));
    this.recognition.stop();
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 2500))]);
    this.#finish();
    this.close();
  }

  close() {
    this.closed = true;
    const { recognition } = this;
    this.recognition = null;
    if (!recognition) return;
    recognition.onresult = recognition.onend = recognition.onerror = recognition.onstart = null;
    recognition.abort();
  }
}
