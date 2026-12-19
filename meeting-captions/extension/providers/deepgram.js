// https://developers.deepgram.com/reference/speech-to-text/listen-streaming
import { ProviderError, openSocket, waitForClose } from "./provider.js";

const SENTENCE_END = /[.?!。？！؟।…]["'”’)\]]*$/;
const MAX_WORDS = 40;
const IDLE_FLUSH_MS = 2500;

export class DeepgramProvider {
  static translates = false;

  constructor({ settings, channels, sampleRate }, handlers) {
    Object.assign(this, { settings, channels, sampleRate, handlers });
    this.socket = null;
    this.count = 0;
    this.pending = new Map(); // channel -> confirmed segments not yet emitted as one utterance
  }

  url() {
    const languages = this.settings.spokenLanguages;
    const single = languages.length === 1;
    const params = new URLSearchParams({
      model: "nova-3",
      language: single ? languages[0] : "multi",
      encoding: "linear16",
      sample_rate: this.sampleRate,
      channels: this.channels,
      multichannel: this.channels > 1,
      interim_results: true,
      smart_format: true,
      endpointing: single ? 300 : 100, // 100 ms is Deepgram's advice for mixed languages
      utterance_end_ms: 1000,
    });
    if (!single) for (const language of languages) params.append("language_hint", language);
    if (this.settings.identifySpeakers) params.set("diarize_model", "latest");
    return `${this.settings.endpoints.deepgram}/v1/listen?${params}`;
  }

  async connect() {
    let socket;
    try {
      // Browsers cannot set an Authorization header on a WebSocket, so the key goes in the subprotocol.
      socket = await openSocket(this.url(), ["token", this.settings.deepgramKey]);
    } catch {
      // The browser hides the HTTP status here, so a bad key and a network fault look the same.
      throw new ProviderError("Could not connect to Deepgram. Check the API key and your internet connection.");
    }
    this.socket = socket;
    socket.onmessage = ({ data }) => this.#receive(JSON.parse(data));
    socket.onclose = ({ code, reason }) => {
      if (this.socket !== socket) return;
      this.#flushAll();
      this.socket = null;
      this.handlers.onClose({ reason: reason || `closed with code ${code}` });
    };
    return { fresh: true };
  }

  #receive(message) {
    if (message.type === "Results") this.#results(message);
    else if (message.type === "UtteranceEnd") this.#flush(message.channel?.[0] ?? 0);
    else if (message.type === "Error") console.warn("Deepgram error", message);
  }

  #results(message) {
    const channel = message.channel_index?.[0] ?? 0;
    const best = message.channel.alternatives[0];
    const text = best?.transcript.trim() ?? "";
    const segments = this.pending.get(channel)?.segments ?? [];

    if (!message.is_final) {
      if (!text) return;
      this.handlers.onPartial({
        channel,
        text: joinText([...segments.map((s) => s.text), text]),
        language: best.languages?.[0] ?? null,
        speaker: best.words?.at(-1)?.speaker ?? null,
      });
      return;
    }

    if (text) {
      segments.push({ text, words: best.words ?? [], languages: best.languages ?? [], start: message.start, end: message.start + message.duration });
      clearTimeout(this.pending.get(channel)?.timer);
      this.pending.set(channel, { segments, timer: setTimeout(() => this.#flush(channel), IDLE_FLUSH_MS) });
      this.handlers.onPartial({
        channel,
        text: joinText(segments.map((s) => s.text)),
        language: segments[0].languages[0] ?? null,
        speaker: segments.at(-1).words.at(-1)?.speaker ?? null,
      });
    }
    // Short pauses split sentences, which reads badly and translates worse. Hold
    // segments until the sentence ends, the speaker stops, or it gets long.
    const words = segments.reduce((n, s) => n + s.words.length, 0);
    const sentenceDone = message.speech_final && SENTENCE_END.test(segments.at(-1)?.text ?? "");
    if (sentenceDone || words >= MAX_WORDS) this.#flush(channel);
  }

  #flush(channel) {
    const pending = this.pending.get(channel);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(channel);
    for (const turn of splitBySpeaker(pending.segments)) {
      this.handlers.onFinal({ ...turn, channel, id: `${channel}-${this.count++}` });
    }
  }

  #flushAll() {
    for (const channel of [...this.pending.keys()]) this.#flush(channel);
  }

  send(buffer) {
    this.socket.send(buffer);
  }

  get backlog() {
    return this.socket?.bufferedAmount ?? 0;
  }

  async stop() {
    const socket = this.socket;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.onclose = null;
      socket.send(JSON.stringify({ type: "CloseStream" }));
      await waitForClose(socket, 3000);
      this.#flushAll();
    }
    this.close();
  }

  close() {
    for (const { timer } of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onmessage = socket.onclose = null;
    socket.close(1000);
  }
}

// Chinese, Japanese and Thai are written without spaces between words.
const NO_SPACE = /[\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF]$/;
const joinText = (parts) => parts.reduce((all, part) => (all ? all + (NO_SPACE.test(all) ? "" : " ") + part : part), "");

/** Merges segments into one utterance per run of the same speaker. */
export function splitBySpeaker(segments) {
  const turns = [];
  for (const segment of segments) {
    const runs = [];
    for (const word of segment.words) {
      const speaker = word.speaker ?? null;
      if (runs.at(-1)?.speaker !== speaker) runs.push({ speaker, words: [] });
      runs.at(-1).words.push(word);
    }
    // With one speaker, keep the provider's own formatting of the whole segment.
    const pieces = runs.length > 1
      ? runs.map(({ speaker, words }) => ({
          speaker,
          text: joinText(words.map((w) => w.punctuated_word ?? w.word)),
          start: words[0].start,
          end: words.at(-1).end,
          languages: [...new Set(words.map((w) => w.language).filter(Boolean))],
        }))
      : [{ speaker: runs[0]?.speaker ?? null, text: segment.text, start: segment.start, end: segment.end, languages: segment.languages }];
    for (const piece of pieces) {
      const last = turns.at(-1);
      if (last && last.speaker === piece.speaker) {
        last.text = joinText([last.text, piece.text]);
        last.end = piece.end;
        last.languages = [...new Set([...last.languages, ...piece.languages])];
      } else turns.push({ ...piece });
    }
  }
  return turns.map(({ languages, ...turn }) => ({ ...turn, language: languages[0] ?? null, mixed: languages.length > 1 }));
}
