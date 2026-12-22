// Starts whisper-worker.js and talks to it.
const WORKER = new URL("../offscreen/whisper-worker.js", import.meta.url).href;
// The extension forbids workers by default. This allows exactly one file.
const policy = globalThis.trustedTypes?.createPolicy("whisper-worker", { createScriptURL: () => WORKER });

export class WhisperEngine {
  constructor() {
    this.waiting = new Map();
    this.next = 0;
    this.worker = new Worker(policy ? policy.createScriptURL("") : WORKER, { type: "module" });
    this.worker.onerror = () => this.#failAll(new Error("Whisper could not start."));
    this.worker.onmessage = ({ data }) => {
      if (data.type === "progress") return this.onProgress?.(data);
      const { resolve, reject } = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.type === "done") resolve(data);
      else reject(new Error(data.error));
    };
  }

  /** Downloads the model the first time. Resolves to { graphics, seconds }: the chip, and the time one sentence takes. */
  load(model, onProgress) {
    this.onProgress = onProgress;
    return this.#ask({ type: "load", model });
  }

  /** `audio` is a Float32Array at 16 kHz, up to 30 seconds. Resolves to { text, language }. */
  transcribe(audio, languages) {
    return this.#ask({ type: "transcribe", audio, languages }, [audio.buffer]);
  }

  /** Resolves to { language, sure, speech }: the language, how sure (0 to 1), and whether it was speech. */
  detect(audio, languages) {
    return this.#ask({ type: "detect", audio, languages }, [audio.buffer]);
  }

  #ask(message, transfer = []) {
    if (!this.worker) return Promise.reject(new Error("Whisper was stopped."));
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...message, id }, transfer);
    });
  }

  #failAll(error) {
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }

  close() {
    this.worker?.terminate();
    this.worker = null;
    this.#failAll(new Error("Whisper was stopped."));
  }
}
