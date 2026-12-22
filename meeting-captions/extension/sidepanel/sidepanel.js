import { loadSettings, missingSetup, saveSettings } from "../lib/settings.js";
import { TARGET_LANGUAGES, byName, isRightToLeft, languageName } from "../lib/languages.js";
import { listSessions, loadNotes, loadTranscript, saveNotes } from "../lib/transcript-store.js";
import { fileName, formatTime, notesMarkdown, notesPrompt, notesSections, notesText, transcriptText } from "../lib/export.js";
import { CHROME_SPEECH_LANGUAGES, downloadMissing, missingDownloads, speechVariant } from "../lib/on-device.js";
import { isOwnPage } from "../lib/safety.js";
import { describeClaudeError, generateNotes } from "../lib/claude.js";

const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const send = (message) => chrome.runtime.sendMessage(message).catch(() => {});

let settings = await loadSettings();
let live = { status: "idle", sessionId: null };
let sessions = [];
let shownId = null; // the meeting on screen, which may be an old one
let utterances = new Map();
let notes = null;
let generating = null; // { sessionId, controller }
let preparing = null; // what is being downloaded
let localError = null; // found in the panel itself, so not part of the live state
let needs = new Map(); // heard language to the downloads it still needs

const shown = () => sessions.find((s) => s.id === shownId);
const isActive = () => live.status !== "idle";

// ---------- Controls ----------

$("target").append(new Option("Off", ""), ...byName(TARGET_LANGUAGES).map(({ code, name }) => new Option(name, code)));
$("speech").append(new Option("Detect automatically", "auto"), ...byName(CHROME_SPEECH_LANGUAGES).map(({ code, name }) => new Option(name, code)));
$("speech").onchange = () => saveSettings({ speechLanguage: $("speech").value });

$("accept").onclick = () => saveSettings({ acceptedNotice: true });

/** Downloads missing languages. Must be called directly from a click. Returns whether everything is ready. */
async function prepare(wanted, again = "One more language has to be downloaded. Press Start captions again.") {
  let left = 0;
  localError = null;
  try {
    left = await downloadMissing(wanted, (text) => {
      preparing = text;
      renderState();
    });
    if (left) localError = again;
  } catch (error) {
    localError = error.message;
  }
  preparing = null;
  renderState();
  return !localError;
}

$("target").onchange = async () => {
  const wanted = { ...settings, targetLanguage: $("target").value };
  const ready = await prepare(wanted);
  if (!ready && isActive()) {
    $("target").value = settings.targetLanguage;
    return;
  }
  await send({ type: "set-target", language: wanted.targetLanguage });
};
const resize = (delta) => send({ type: "set-font", fontSize: Math.min(48, Math.max(14, settings.fontSize + delta)) });
$("smaller").onclick = () => resize(-2);
$("larger").onclick = () => resize(2);
$("overlay").onchange = () => send({ type: "set-overlay", on: $("overlay").checked });
$("mic").onchange = async () => {
  const on = $("mic").checked;
  // Neither this panel nor the recorder can show Chrome's microphone prompt, but a normal tab can.
  if (on && (await navigator.permissions.query({ name: "microphone" })).state !== "granted") {
    $("mic").checked = false;
    chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html#microphone") });
    return;
  }
  await send({ type: "set-mic", on });
};
$("settings").onclick = $("alert-settings").onclick = () => chrome.runtime.openOptionsPage();

$("toggle").onclick = async () => {
  localError = null;
  if (isActive()) {
    await send({ type: "stop" });
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!missingSetup(settings) && !(await prepare(settings))) return;
  $("toggle").disabled = true;
  await send({ type: "start", tabId: tab.id });
  renderState();
};

function renderSettings() {
  needs.clear(); // the translation language may have changed
  $("notice").hidden = settings.acceptedNotice;
  $("toggle").hidden = !settings.acceptedNotice;
  $("speech-row").hidden = settings.provider !== "chrome";
  $("speech").value = settings.speechLanguage;
  $("target").value = settings.targetLanguage;
  $("size").textContent = settings.fontSize;
  $("overlay").checked = settings.showOverlay;
  $("mic").checked = settings.includeMic;
  $("mic-note").hidden = !settings.includeMic;
  document.documentElement.style.setProperty("--size", `${settings.fontSize}px`);
}

const STATUS = {
  idle: "Ready",
  connecting: "Connecting…",
  live: "Captions are on",
  reconnecting: "Reconnecting…",
  stopping: "Finishing…",
};
function renderState() {
  $("status").dataset.status = live.status;
  $("status-text").textContent = preparing ?? live.message ?? STATUS[live.status];
  $("toggle").textContent = isActive() ? "Stop captions" : "Start captions";
  $("toggle").disabled = Boolean(preparing) || live.status === "stopping";
  $("speech").disabled = isActive() || Boolean(preparing);
  $("target").disabled = Boolean(preparing);
  const missing = isActive() ? null : missingSetup(settings);
  const error = localError ?? missing ?? live.error;
  $("alert").hidden = !error;
  $("alert-text").textContent = error ?? "";
  $("alert-settings").hidden = !/in Settings|API key|another speech service/.test(error ?? "");
  renderHeard();
  renderEmpty();
}

/** What Detect automatically hears, with a button when that language's speech or translation still has to be downloaded. */
async function renderHeard() {
  const heard = isActive() ? Object.values(live.heard ?? {}) : [];
  for (const { language, state } of heard) {
    const variant = language && state !== "unsupported" && speechVariant(language);
    if (variant && !needs.has(language)) needs.set(language, await missingDownloads({ ...settings, speechLanguage: variant }));
  }
  $("heard").hidden = !heard.length;
  $("heard").replaceChildren(
    ...heard.map(({ speaker, language, state }) => {
      const name = language && languageName(language);
      const missing = needs.get(language) ?? [];
      if (state === "listening") return make("p", { className: "hint", textContent: `${speaker}: listening for the language…` });
      if (state === "ready" && !missing.length) return make("p", { className: "hint", textContent: `${speaker}: ${name}` });
      if (state === "unsupported") {
        return make("p", { className: "hint", textContent: `${speaker}: ${name} heard. Chrome cannot caption it; choose Whisper in Settings for it.` });
      }
      const button = make("button", { className: "primary", textContent: `Download ${name}` });
      button.onclick = async () => {
        await prepare({ ...settings, speechLanguage: speechVariant(language) }, `One more download is needed. Press Download ${name} again.`);
        needs.delete(language);
        renderHeard();
      };
      const what = state === "ready" ? `${name} heard. Its translation is not downloaded yet.` : `${name} heard, but not downloaded yet.`;
      return make("div", { className: "download" }, make("p", { textContent: `${speaker}: ${what}` }), button);
    }),
  );
}

// ---------- Transcript ----------

const scroller = $("scroller");
let following = true;
scroller.onscroll = () => {
  following = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60;
  $("latest").hidden = following;
};
const follow = () => {
  if (following) scroller.scrollTop = scroller.scrollHeight;
};
$("latest").onclick = () => {
  following = true;
  follow();
};

function renderUtterance(u) {
  const item = make("li", { id: `u-${u.id}` });
  if (u.kind === "gap") {
    item.className = "gap";
    item.textContent = u.text;
    return item;
  }
  const meta = make("div", { className: "meta" }, make("b", { textContent: u.speaker }), make("span", { textContent: formatTime(u.start) }));
  if (u.language) meta.append(make("span", { textContent: languageName(u.language) }));
  item.append(meta);
  if (u.translation?.text) {
    const original = make("div", { className: "original", dir: "auto", lang: u.language ?? "", textContent: u.text });
    // Keep both lines on the same side even when one reads right to left.
    original.style.textAlign = isRightToLeft(u.translation.language) ? "right" : "left";
    item.append(
      original,
      make("div", { dir: "auto", lang: u.translation.language, textContent: u.translation.text }),
    );
  } else {
    item.append(make("div", { dir: "auto", lang: u.language ?? "", textContent: u.text }));
    if (u.translation?.error) item.append(make("div", { className: "failed", textContent: u.translation.error }));
  }
  return item;
}

function renderEmpty() {
  const empty = !utterances.size && !$("partials").children.length;
  $("transcript-actions").hidden = !utterances.size;
  $("empty").hidden = !empty;
  if (!empty) return;
  $("empty").textContent =
    isActive() && live.sessionId === shownId
      ? "Listening. Captions appear here when someone speaks."
      : shown()
        ? "Nothing was captioned in this meeting."
        : "Open your meeting in this window, click the Meeting Captions icon in the toolbar, then press Start captions.";
}

async function show(sessionId) {
  shownId = sessionId;
  sessions = await listSessions();
  const session = shown();
  const loaded = session ? await loadTranscript(session) : [];
  const loadedNotes = session ? await loadNotes(session.id) : null;
  utterances = new Map(loaded.map((u) => [u.id, u]));
  notes = loadedNotes;
  $("lines").replaceChildren(...loaded.map(renderUtterance));
  $("partials").replaceChildren();
  renderSessions();
  renderNotes();
  renderEmpty();
  following = true;
  $("latest").hidden = true;
  follow();
}

function renderSessions() {
  $("sessions").hidden = !sessions.length;
  $("sessions").replaceChildren(
    ...sessions.map((s) => {
      const when = new Date(s.startedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      return new Option(`${when}, ${s.title}`, s.id, false, s.id === shownId);
    }),
  );
}

function onCaption(event) {
  if (shownId !== live.sessionId) return;
  if (event.type === "partial") {
    const id = `partial-${event.channel}`;
    const item = make(
      "li",
      { id },
      make("div", { className: "meta" }, make("b", { textContent: event.speaker })),
      make("div", { dir: "auto", textContent: event.text }),
    );
    const old = $(id);
    if (old) old.replaceWith(item);
    else $("partials").append(item);
  } else if (event.type === "final") {
    const { utterance } = event;
    $(`partial-${utterance.channel}`)?.remove();
    if (!utterances.has(utterance.id)) {
      const item = renderUtterance(utterance);
      item.classList.add("new");
      $("lines").append(item);
    }
    utterances.set(utterance.id, utterance);
    if (utterances.size === 1) renderNotes(); // notes just became possible
  } else if (event.type === "translation") {
    const utterance = utterances.get(event.id);
    if (!utterance) return;
    utterance.translation = { language: event.language, text: event.text, error: event.error };
    $(`u-${event.id}`)?.replaceChildren(...renderUtterance(utterance).childNodes); // keeps the bubble, and its movement
  } else if (event.type === "status" && event.status === "reconnecting") {
    $("partials").replaceChildren();
  }
  renderEmpty();
  follow();
}

// ---------- Notes ----------

function renderNotes() {
  const busy = generating?.sessionId === shownId;
  $("generate").textContent = busy ? "Cancel" : notes ? "Generate again" : "Generate meeting notes";
  $("generate").disabled = !busy && (!utterances.size || Boolean(generating));
  $("generate").hidden = !settings.anthropicKey;
  $("copy-prompt").disabled = !utterances.size;
  $("notes-actions").hidden = !notes;
  $("notes-hint").hidden = Boolean(notes) && !busy;
  $("notes-hint").textContent = busy
    ? "Writing notes. Keep this panel open until they appear."
    : utterances.size
      ? settings.anthropicKey
        ? "Claude turns the transcript into a summary, decisions, action items and open questions."
        : "Press Copy for Claude, then paste into claude.ai to get a summary, decisions and action items. With an Anthropic API key in Settings, notes are written here instead."
      : "Notes become available once something has been captioned.";
  $("notes").replaceChildren();
  if (!notes) return;
  $("notes").append(make("h2", { dir: "auto", textContent: notes.title }));
  for (const { heading, text, items, empty } of notesSections(notes)) {
    $("notes").append(make("h3", { textContent: heading }));
    if (text !== undefined) $("notes").append(make("p", { dir: "auto", textContent: text }));
    else if (!items.length) $("notes").append(make("p", { className: "hint", textContent: empty }));
    else $("notes").append(make("ul", {}, ...items.map((i) => make("li", { dir: "auto", textContent: i }))));
  }
}

$("generate").onclick = async () => {
  if (generating) {
    generating.controller.abort();
    return;
  }
  localError = settings.anthropicKey ? null : "Meeting notes need an Anthropic API key. Add one in Settings.";
  renderState();
  if (localError) return;
  const session = shown();
  const { signal } = (generating = { sessionId: session.id, controller: new AbortController() }).controller;
  renderNotes();
  try {
    const transcript = transcriptText([...utterances.values()], { translations: false });
    const result = await generateNotes({ settings, session, transcript, signal });
    await saveNotes(session.id, result);
    if (shownId === session.id) notes = result;
  } catch (error) {
    if (!signal.aborted) localError = `Notes were not created. ${describeClaudeError(error)}`;
  } finally {
    generating = null;
    renderNotes();
    renderState();
  }
};

// ---------- Export ----------

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 1800);
}
async function copy(text) {
  await navigator.clipboard.writeText(text);
  toast("Copied");
}
function download(name, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  make("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const fullTranscript = () => transcriptText([...utterances.values()]);
$("copy-transcript").onclick = () => copy(fullTranscript());
$("save-transcript").onclick = () => download(fileName(shown(), "transcript", "txt"), fullTranscript());
$("copy-prompt").onclick = () => copy(notesPrompt(shown(), transcriptText([...utterances.values()], { translations: false })));
$("copy-notes").onclick = () => copy(notesMarkdown(notes, shown()));
$("save-md").onclick = () => download(fileName(shown(), "notes", "md"), notesMarkdown(notes, shown()), "text/markdown");
$("save-txt").onclick = () => download(fileName(shown(), "notes", "txt"), notesText(notes, shown()));
$("delete").onclick = async () => {
  if (isActive() && shownId === live.sessionId) {
    toast("Stop captions first");
    return;
  }
  if (!confirm("Delete this transcript and its notes? This cannot be undone.")) return;
  const id = shownId;
  inOrder(async () => {
    await send({ type: "delete-session", id });
    await show((await listSessions())[0]?.id ?? null);
  });
};

// ---------- Tabs ----------

const tabs = [$("tab-transcript"), $("tab-notes")];
function selectTab(tab) {
  for (const t of tabs) {
    t.setAttribute("aria-selected", t === tab);
    t.tabIndex = t === tab ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = t !== tab;
  }
  if (tab === tabs[0]) follow();
}
tabs.forEach((tab, i) => {
  tab.onclick = () => selectTab(tab);
  tab.onkeydown = ({ key }) => {
    if (key !== "ArrowLeft" && key !== "ArrowRight") return;
    selectTab(tabs[1 - i]);
    tabs[1 - i].focus();
  };
});

// ---------- Live updates ----------

// Everything that changes the screen runs in order, so captions that arrive
// while a transcript is loading are neither lost nor shown twice.
let work = Promise.resolve();
const inOrder = (task) => (work = work.then(task).catch(console.error));

$("sessions").onchange = () => inOrder(() => show($("sessions").value));

chrome.runtime.onMessage.addListener((message, sender) => {
  if (isOwnPage(sender) && message.type === "caption-event") inOrder(() => onCaption(message.event));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (changes.settings || changes.keys) {
    inOrder(async () => {
      settings = await loadSettings();
      localError = null;
      renderSettings();
      renderState();
      renderNotes();
    });
  }
  if (area === "session" && changes.live) {
    inOrder(async () => {
      const previous = live.sessionId;
      live = changes.live.newValue;
      if (live.sessionId !== previous) await show(live.sessionId);
      renderState();
    });
  }
});
inOrder(async () => {
  live = { ...live, ...(await chrome.storage.session.get("live")).live };
  renderSettings();
  await show(live.sessionId ?? (await listSessions())[0]?.id ?? null);
  renderState();
});
