// Every code here is accepted by Gladia, Deepgram Nova-3 multilingual and Whisper.
export const SPOKEN_LANGUAGES = [
  "ar", "bn", "bg", "ca", "zh", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "gu",
  "he", "hi", "hu", "id", "it", "ja", "kn", "ko", "lv", "lt", "mk", "ms", "mr", "no", "fa", "pl",
  "pt", "ro", "ru", "sr", "sk", "sl", "es", "sv", "tl", "ta", "te", "th", "tr", "uk", "vi",
];
export const TARGET_LANGUAGES = [...SPOKEN_LANGUAGES, "ml", "pa", "sw", "ur"];

const names = new Intl.DisplayNames(["en"], { type: "language" });
export const languageName = (code) => {
  try {
    return names.of(code);
  } catch {
    return code;
  }
};
export const byName = (codes) =>
  codes.map((code) => ({ code, name: languageName(code) })).sort((a, b) => a.name.localeCompare(b.name));

export const isRightToLeft = (code) => /^(ar|fa|he|ur)/.test(code);

export const sameLanguage = (a, b) =>
  Boolean(a && b) && a.split("-")[0].toLowerCase() === b.split("-")[0].toLowerCase();
