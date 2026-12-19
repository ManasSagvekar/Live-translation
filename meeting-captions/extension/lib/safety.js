// Guards for input that comes from outside: web pages, speech services and whoever is talking.

/**
 * True for this extension's own pages and worker, false for its scripts inside
 * web pages. Those share the same sender.id, so checking only the id is not enough.
 */
export const isOwnPage = (sender) =>
  sender.id === chrome.runtime.id && Boolean(sender.url?.startsWith(chrome.runtime.getURL("")));

const MAX_TEXT = 2000;
// Control characters, and the invisible ones that reorder the text around them.
const UNSAFE = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]+/gu;

/** One line of plain text, so nothing said or sent can imitate the structure around it. */
export const cleanLine = (text, max = MAX_TEXT) => String(text ?? "").slice(0, max).replace(UNSAFE, " ").trim();

export const cleanLanguage = (code) => (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(code ?? "") ? code : null);

/** Stops text from closing the tags that mark it as data in a prompt. */
export const promptData = (text) => text.replaceAll("<", "‹").replaceAll(">", "›");

/** Text as Markdown that shows literally: no links, images, HTML or new blocks. */
export const markdownText = (text) =>
  cleanLine(text, Infinity)
    .replace(/[\\`*_[\]<>|~]/g, "\\$&")
    .replace(/^([#+-]|\d+(?=[.)]))/, (start) => (/^\d/.test(start) ? `${start}\\` : `\\${start}`));
