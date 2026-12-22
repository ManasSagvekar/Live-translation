import { TARGET_LANGUAGES } from "./languages.js";

const ownLanguage = (globalThis.navigator?.language ?? "en").split("-")[0];

export const DEFAULT_SETTINGS = {
  acceptedNotice: false, // the notice about consent, shown before the first use
  provider: "chrome", // runs on this computer, free, no key
  speechLanguage: "auto", // Chrome only: "auto" works out each sentence's language; or one language such as "en-US"
  whisperModel: "large",
  whisperDownloaded: {}, // for example { large: true }
  gladiaKey: "",
  deepgramKey: "",
  anthropicKey: "",
  rememberKeys: true, // false: keys are held in memory only and forgotten when Chrome closes
  // Languages you expect to hear (all services except Chrome). Two or more turns on per-sentence detection.
  spokenLanguages: ["en", "ar", "es", "hi", "fr"],
  targetLanguage: TARGET_LANGUAGES.includes(ownLanguage) ? ownLanguage : "en", // "" means no translation
  translator: "auto", // "auto": the provider's own translation if it has one; "claude": always Claude
  includeMic: false,
  identifySpeakers: true, // Deepgram only
  translationModel: "claude-haiku-5-5",
  notesModel: "claude-sonnet-5-5",
  fontSize: 22,
  showOverlay: true,
  overlayBox: null,
  // Point these at your own backend when you distribute the extension, and allow
  // the new addresses under connect-src in manifest.json.
  endpoints: {
    gladia: "https://api.gladia.io",
    deepgram: "wss://api.deepgram.com",
    anthropic: "https://api.anthropic.com",
  },
};

const KEYS = ["gladiaKey", "deepgramKey", "anthropicKey"];

async function stored() {
  const [{ settings = {} }, { keys = {} }] = await Promise.all([
    chrome.storage.local.get("settings"),
    chrome.storage.session.get("keys"),
  ]);
  return { ...settings, ...keys };
}

export async function loadSettings() {
  const settings = await stored();
  return {
    ...DEFAULT_SETTINGS,
    ...settings,
    endpoints: { ...DEFAULT_SETTINGS.endpoints, ...settings.endpoints },
  };
}

export async function saveSettings(patch) {
  const onDisk = (await chrome.storage.local.get("settings")).settings ?? {};
  const settings = { ...(await stored()), ...patch };
  const forgotten = KEYS.some((name) => onDisk[name] && (settings.rememberKeys === false || settings[name] !== onDisk[name]));
  await store(settings);
  if (forgotten) await scrub();
}

/**
 * Chrome's database only appends, so an overwritten key stays readable in its files.
 * Writing enough other data makes Chrome rewrite them without the old values.
 */
async function scrub() {
  try {
    for (let round = 0; round < 12; round++) {
      const noise = Array.from({ length: 32 }, () => String.fromCharCode(...crypto.getRandomValues(new Uint8Array(65_536)).map((b) => 33 + (b % 90)))).join("");
      await chrome.storage.local.set({ scrub: noise });
    }
  } catch (error) {
    console.warn("Old keys may still be in Chrome's files", error); // the storage is nearly full
  } finally {
    await chrome.storage.local.remove("scrub");
  }
}

async function store(settings) {
  if (settings.rememberKeys !== false) {
    await chrome.storage.local.set({ settings });
    await chrome.storage.session.remove("keys");
    return;
  }
  const keys = {};
  for (const name of KEYS) {
    keys[name] = settings[name] ?? "";
    delete settings[name];
  }
  await chrome.storage.session.set({ keys });
  await chrome.storage.local.set({ settings });
}

/** True when translations need an Anthropic key (no built-in translation, or Claude was chosen). */
export function usesClaudeTranslation(settings) {
  return settings.translator === "claude" || settings.provider === "deepgram";
}

/** True when Chrome translates on this computer. */
export const usesChromeTranslation = (settings) =>
  !usesClaudeTranslation(settings) && (settings.provider === "chrome" || settings.provider === "whisper");

/** Returns a message describing what is missing before captions can start, or null. */
export function missingSetup(settings) {
  if (settings.provider === "whisper" && !settings.whisperDownloaded[settings.whisperModel]) return "Download Whisper in Settings before you start.";
  if (settings.provider === "gladia" && !settings.gladiaKey) return "Add your Gladia API key in Settings.";
  if (settings.provider === "deepgram" && !settings.deepgramKey) return "Add your Deepgram API key in Settings.";
  if (settings.targetLanguage && usesClaudeTranslation(settings) && !settings.anthropicKey) {
    return "Translation needs an Anthropic API key. Add one in Settings, or set Translate to Off.";
  }
  return null;
}
