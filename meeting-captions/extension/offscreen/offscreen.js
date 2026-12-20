// Holds the audio graph and the speech connection, which a Manifest V3 service
// worker cannot do because Chrome shuts it down when idle.
import { AudioCapture } from "./audio.js";
import { CaptionSession } from "./session.js";
import { PROVIDERS } from "../providers/index.js";
import { ClaudeTranslator } from "../lib/claude.js";
import { ChromeTranslator } from "../lib/on-device.js";
import { isOwnPage } from "../lib/safety.js";
import { usesChromeTranslation, usesClaudeTranslation } from "../lib/settings.js";

let capture = null;
let session = null;

const emit = (event) => chrome.runtime.sendMessage({ type: "caption-event", event }).catch(() => {});

const makeTranslator = (settings) => {
  if (usesChromeTranslation(settings)) return new ChromeTranslator();
  return usesClaudeTranslation(settings) && settings.anthropicKey ? new ClaudeTranslator(settings) : null;
};

async function start({ streamId, settings }) {
  if (session) throw new Error("Captions are already running.");
  session = new CaptionSession({
    settings,
    Provider: PROVIDERS[settings.provider],
    translator: makeTranslator(settings),
    emit,
    onFatal: (error) => chrome.runtime.sendMessage({ type: "capture-ended", error: error.message }),
  });
  capture = new AudioCapture({
    onBlock: (block) => session?.push(block),
    onEnded: () => chrome.runtime.sendMessage({ type: "capture-ended", error: null }),
  });
  try {
    // First, because the stream id expires within seconds.
    await capture.start(streamId);
    if (settings.includeMic) await useMic();
    await session.start();
  } catch (error) {
    await stop();
    throw error;
  }
}

async function useMic() {
  try {
    await capture.enableMic();
  } catch {
    throw new Error("Chrome has not allowed the microphone. Allow it in Settings, or turn My microphone off.");
  }
}

async function stop() {
  const [oldCapture, oldSession] = [capture, session];
  capture = session = null;
  await oldCapture?.stop();
  await oldSession?.stop();
}

const commands = {
  start,
  stop,
  "set-target"({ settings }) {
    // The Anthropic key may have been added after captions started.
    if (session && !session.translator) session.translator = makeTranslator(settings);
    return session?.setTarget(settings.targetLanguage);
  },
  async "set-mic"({ on }) {
    if (!session) return;
    if (on) await useMic();
    else capture.disableMic();
    await session.setChannels(on ? 2 : 1);
  },
};

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== "offscreen" || !isOwnPage(sender)) return;
  Promise.resolve(commands[message.type]?.(message))
    .then(() => respond({ ok: true }))
    .catch((error) => respond({ ok: false, error: error.message }));
  return true;
});
