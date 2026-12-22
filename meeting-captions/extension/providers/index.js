import { AutoProvider } from "./auto.js";
import { ChromeProvider } from "./chrome.js";
import { WhisperProvider } from "./whisper.js";
import { GladiaProvider } from "./gladia.js";
import { DeepgramProvider } from "./deepgram.js";

// To add a provider: implement the contract in provider.js and list it here.
export const PROVIDERS = {
  chrome: ChromeProvider,
  whisper: WhisperProvider,
  gladia: GladiaProvider,
  deepgram: DeepgramProvider,
};

/** Chrome's recognition with Detect automatically uses a small Whisper model to choose the language. */
export const providerFor = (settings) =>
  settings.provider === "chrome" && settings.speechLanguage === "auto" ? AutoProvider : PROVIDERS[settings.provider];
