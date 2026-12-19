export const DEFAULT_SETTINGS = {
  provider: "gladia",
  gladiaKey: "",
  deepgramKey: "",
  anthropicKey: "",
  rememberKeys: true, // false: keys are held in memory only and forgotten when Chrome closes
  // Languages you expect to hear. Two or more turns on per-sentence detection.
  spokenLanguages: ["en", "ar", "es", "hi", "fr"],
  targetLanguage: "", // "" means no translation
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
  const settings = { ...(await stored()), ...patch };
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
  return settings.translator === "claude" || settings.provider !== "gladia";
}

/** Returns a message describing what is missing before captions can start, or null. */
export function missingSetup(settings) {
  if (settings.provider === "gladia" && !settings.gladiaKey) return "Add your Gladia API key in Settings.";
  if (settings.provider === "deepgram" && !settings.deepgramKey) return "Add your Deepgram API key in Settings.";
  if (settings.targetLanguage && usesClaudeTranslation(settings) && !settings.anthropicKey) {
    return "Translation needs an Anthropic API key. Add one in Settings, or set Translate to Off.";
  }
  return null;
}
