// https://docs.gladia.io/api-reference/v2/live/init
import { ProviderError, openSocket, waitForClose } from "./provider.js";

export class GladiaProvider {
  static translates = true;

  constructor({ settings, channels, sampleRate, targetLanguage }, handlers) {
    Object.assign(this, { settings, channels, sampleRate, targetLanguage, handlers });
    this.sessionUrl = null;
    this.socket = null;
  }

  async connect() {
    const fresh = !this.sessionUrl;
    if (fresh) this.sessionUrl = await this.#createSession();
    try {
      this.socket = await openSocket(this.sessionUrl);
    } catch (error) {
      this.sessionUrl = null; // the session may have expired, so the next attempt makes a new one
      throw error;
    }
    const socket = this.socket;
    socket.onmessage = ({ data }) => this.#receive(JSON.parse(data));
    socket.onclose = ({ code, reason }) => {
      if (this.socket !== socket) return;
      this.socket = null;
      // 1000 means Gladia ended the session (for example at its 3-hour limit).
      // After any other code the same URL resumes it.
      if (code === 1000) this.sessionUrl = null;
      this.handlers.onClose({ reason: reason || `closed with code ${code}` });
    };
    return { fresh };
  }

  async #createSession() {
    const languages = this.settings.spokenLanguages;
    const translate = Boolean(this.targetLanguage);
    let response;
    try {
      response = await fetch(`${this.settings.endpoints.gladia}/v2/live`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Gladia-Key": this.settings.gladiaKey },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          model: "solaria-1",
          encoding: "wav/pcm",
          bit_depth: 16,
          sample_rate: this.sampleRate,
          channels: this.channels,
          endpointing: 0.3,
          maximum_duration_without_endpointing: 5,
          // Gladia advises against code switching with an empty list.
          language_config: { languages, code_switching: languages.length > 1 },
          realtime_processing: translate
            ? { translation: true, translation_config: { target_languages: [this.targetLanguage], model: "enhanced" } }
            : {},
          messages_config: {
            receive_partial_transcripts: true,
            receive_final_transcripts: true,
            receive_realtime_processing_events: true,
            receive_errors: true,
            receive_speech_events: false,
            receive_pre_processing_events: false,
            receive_post_processing_events: false,
            receive_acknowledgments: false,
          },
        }),
      });
    } catch {
      throw new ProviderError("Could not reach Gladia. Check your internet connection.");
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const detail = body.validation_errors?.join?.("; ") || body.message || `HTTP ${response.status}`;
      if (response.status === 401) throw new ProviderError("Gladia rejected the API key.", { fatal: true });
      const fatal = response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
      throw new ProviderError(`Gladia could not start a session: ${detail}`, { fatal });
    }
    return (await response.json()).url;
  }

  #receive(message) {
    if (message.type === "transcript") {
      const { id, is_final: isFinal, utterance } = message.data;
      const text = utterance.text.trim();
      if (!text) return;
      const result = {
        channel: utterance.channel ?? 0,
        text,
        language: utterance.language ?? null,
        speaker: null, // Gladia does not separate speakers in live sessions
      };
      if (isFinal) this.handlers.onFinal({ ...result, id, start: utterance.start, end: utterance.end });
      else this.handlers.onPartial(result);
    } else if (message.type === "translation") {
      const { data, error } = message;
      if (error || !data) {
        console.warn("Gladia translation failed", error);
        if (data?.utterance_id) {
          this.handlers.onTranslation({ id: data.utterance_id, language: this.targetLanguage, error: "Translation failed" });
        }
        return;
      }
      this.handlers.onTranslation({
        id: data.utterance_id,
        language: data.target_language,
        sourceLanguage: data.original_language,
        text: data.translated_utterance.text.trim(),
      });
    } else if (message.type === "error" || message.error) {
      console.warn("Gladia error", message);
    }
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
      socket.send(JSON.stringify({ type: "stop_recording" }));
      await waitForClose(socket, 4000);
    }
    this.close();
  }

  close() {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onmessage = socket.onclose = null;
    socket.close(1000);
  }
}
