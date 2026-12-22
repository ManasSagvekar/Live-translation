// Chrome's own speech recognition and translation, which run on this computer.
// Each language is downloaded once. Chrome starts a download only after a click
// in one of the extension's pages, and usually allows just one per click.
import { languageName, sameLanguage } from "./languages.js";
import { usesChromeTranslation } from "./settings.js";

export const CHROME_SPEECH_LANGUAGES = [
  "en-US", "en-GB", "en-IN", "es-ES", "es-US", "fr-FR", "de-DE", "it-IT", "pt-BR", "hi-IN", "ja-JP", "ko-KR",
  "cmn-Hans-CN", "cmn-Hant-TW", "id-ID", "pl-PL", "ru-RU", "tr-TR", "vi-VN", "th-TH",
];
/** "en-US" to "en", as the translator and the transcript use it. */
export const baseLanguage = (code) => code.split("-")[0].replace("cmn", "zh");

/** The Chrome speech language for "es": the region this browser prefers, or the first offered. Null when none. */
export function speechVariant(language) {
  const options = CHROME_SPEECH_LANGUAGES.filter((code) => baseLanguage(code) === language);
  const preferred = (globalThis.navigator?.languages ?? []).map((l) => l.toLowerCase());
  return options.find((code) => preferred.includes(code.toLowerCase())) ?? options[0] ?? null;
}

const speechOptions = (language) => ({ langs: [language], processLocally: true });

/** "available", "downloadable", "downloading" or "unavailable". */
export async function speechState(language) {
  // Without processLocally, Chrome would send the audio to Google.
  if (!globalThis.SpeechRecognition?.available || !("processLocally" in SpeechRecognition.prototype)) return "unavailable";
  return SpeechRecognition.available(speechOptions(language));
}
export async function translationState(sourceLanguage, targetLanguage) {
  return globalThis.Translator ? Translator.availability({ sourceLanguage, targetLanguage }) : "unavailable";
}

/** What still has to be downloaded before captions can start with these settings. */
export async function missingDownloads(settings) {
  const missing = [];
  const { provider, speechLanguage, spokenLanguages, targetLanguage: target } = settings;
  // With Detect automatically, each language is offered for download when it is first heard.
  if (provider === "chrome" && speechLanguage !== "auto" && (await speechState(speechLanguage)) !== "available") {
    missing.push({
      name: `${languageName(speechLanguage)} speech`,
      state: await speechState(speechLanguage),
      async download() {
        if (!(await SpeechRecognition.install(speechOptions(speechLanguage)))) throw new Error("Chrome could not download it. Check your internet connection and try again.");
      },
    });
  }
  if (target && usesChromeTranslation(settings)) {
    const sources = provider !== "chrome" ? spokenLanguages : speechLanguage === "auto" ? [] : [baseLanguage(speechLanguage)];
    for (const source of sources.filter((s) => !sameLanguage(s, target))) {
      const state = await translationState(source, target);
      if (state === "available") continue;
      missing.push({
        name: `${languageName(source)} to ${languageName(target)} translation`,
        state,
        async download(onProgress) {
          const translator = await Translator.create({
            sourceLanguage: source,
            targetLanguage: target,
            monitor: (m) => m.addEventListener("downloadprogress", ({ loaded }) => onProgress?.(loaded)),
          });
          translator.destroy();
        },
      });
    }
  }
  return missing;
}

/**
 * Call this directly from a click. Downloads as much as Chrome allows for that one
 * click and resolves to the number still missing. Throws when a language is not offered.
 */
export async function downloadMissing(settings, onStatus) {
  const missing = await missingDownloads(settings);
  const impossible = missing.find((m) => m.state === "unavailable");
  if (impossible) {
    throw new Error(
      `Chrome does not offer ${impossible.name} on this computer. ` +
        (/speech$/.test(impossible.name) ? "Update Chrome, or choose another speech service." : "Choose another language, or set Translate to Off."),
    );
  }
  let done = 0;
  for (const { name, download } of missing) {
    onStatus(`Downloading ${name} (once only)…`);
    try {
      await download((share) => onStatus(`Downloading ${name}: ${Math.round(share * 100)}%`));
    } catch (error) {
      if (error.name === "NotAllowedError") break; // needs another click
      throw error;
    }
    done++;
  }
  return missing.length - done;
}

export class ChromeTranslator {
  constructor() {
    this.ready = new Map();
  }

  async translate(text, targetLanguage, sourceLanguage) {
    const pair = `${sourceLanguage}>${targetLanguage}`;
    if (!this.ready.has(pair)) {
      const state = await translationState(sourceLanguage, targetLanguage);
      if (state !== "available") {
        throw Object.assign(new Error(`Translation ${pair} is ${state}`), {
          forUser: state === "unavailable"
            ? `Chrome cannot translate ${languageName(sourceLanguage)} to ${languageName(targetLanguage)}.`
            : `Translation from ${languageName(sourceLanguage)} to ${languageName(targetLanguage)} is not downloaded yet.`,
        });
      }
      const created = Translator.create({ sourceLanguage, targetLanguage });
      this.ready.set(pair, created);
      created.catch(() => this.ready.delete(pair));
    }
    return (await this.ready.get(pair)).translate(text);
  }
}
