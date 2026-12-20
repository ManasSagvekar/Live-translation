/**
 * The contract every speech-to-text provider follows.
 *
 *   new Provider({ settings, channels, sampleRate, targetLanguage }, handlers)
 *   await connect()   opens, or reopens, the stream. Resolves to { fresh }: true when the
 *                     provider's clock and utterance ids start again from zero.
 *   send(arrayBuffer) 16-bit little-endian PCM, interleaved when channels is 2
 *   backlog           bytes accepted by send() but not yet on the network
 *   await stop()      asks for the last results, waits briefly for them, then closes
 *   close()           closes now; no handler is called afterwards
 *
 * Handlers:
 *   onPartial({ channel, text, language, speaker })
 *   onFinal({ id, channel, text, language, mixed, speaker, start, end })   seconds
 *   onTranslation({ id, language, sourceLanguage, text | error })
 *   onGap({ id, start, end, reason })   some speech was skipped
 *   onClose({ reason })   only when the stream drops unexpectedly
 *
 * Channel 0 is the meeting tab and channel 1 is the user's microphone.
 * `static translates` says whether the provider sends onTranslation itself.
 */
export class ProviderError extends Error {
  /** fatal: retrying cannot help, for example when a key is rejected. */
  constructor(message, { fatal = false } = {}) {
    super(message);
    this.name = "ProviderError";
    this.fatal = fatal;
  }
}

const CONNECT_TIMEOUT_MS = 10_000;

export function openSocket(url, protocols) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, protocols);
    socket.binaryType = "arraybuffer";
    const fail = () => {
      clearTimeout(timer);
      socket.onopen = socket.onclose = socket.onerror = null;
      socket.close();
      reject(new ProviderError("The speech service did not accept the connection."));
    };
    const timer = setTimeout(fail, CONNECT_TIMEOUT_MS);
    socket.onclose = socket.onerror = fail;
    socket.onopen = () => {
      clearTimeout(timer);
      socket.onopen = socket.onclose = socket.onerror = null;
      resolve(socket);
    };
  });
}

/** Resolves when the socket closes, or after `ms` if it does not. */
export function waitForClose(socket, ms) {
  if (socket.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    socket.addEventListener("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
