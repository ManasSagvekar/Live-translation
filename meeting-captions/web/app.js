// The website. It shares the speech, translation and transcript code with the
// extension; only the page itself and the way it gets the tab's audio differ.
import { AudioCapture } from "./offscreen/audio.js";
import { CaptionSession } from "./offscreen/session.js";
import { ChromeProvider } from "./providers/chrome.js";
import { WhisperProvider } from "./providers/whisper.js";
import { fileName, formatTime, notesPrompt, transcriptText } from "./lib/export.js";
import { SPOKEN_LANGUAGES, TARGET_LANGUAGES, byName, languageName } from "./lib/languages.js";
import { CHROME_SPEECH_LANGUAGES, ChromeTranslator, downloadMissing } from "./lib/on-device.js";
import { DEFAULT_SETTINGS } from "./lib/settings.js";
import { local } from "./lib/storage.js";
import { appendUtterance, createSession, deleteSession, endSession, listSessions, loadTranscript, setTranslation } from "./lib/transcript-store.js";
import { WhisperEngine } from "./lib/whisper-engine.js";

const PROVIDERS = { chrome: ChromeProvider, whisper: WhisperProvider };
const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const settings = { ...DEFAULT_SETTINGS, ...(await local.get("settings")).settings };
const save = (patch) => {
  Object.assign(settings, patch);
  render();
  return local.set({ settings });
};

let state = "idle"; // idle, busy, live
let statusText = "Ready";
let capture = null;
let session = null;
let stopping = null;
let liveId = null; // the transcript being written
let shownId = null; // the transcript on screen
let sessions = [];
let utterances = new Map();
const partials = new Map(); // of the live meeting, by channel
const recent = []; // the last captions, for the floating window
let float = null;

// ---------- Controls ----------

$("speechLanguage").append(...byName(CHROME_SPEECH_LANGUAGES).map(({ code, name }) => new Option(name, code)));
$("targetLanguage").append(new Option("Off", ""), ...byName(TARGET_LANGUAGES).map(({ code, name }) => new Option(name, code)));
for (const id of ["provider", "speechLanguage", "targetLanguage"]) $(id).value = settings[id];
$("provider").onchange = () => save({ provider: $("provider").value });
$("speechLanguage").onchange = () => save({ speechLanguage: $("speechLanguage").value });
$("includeMic").checked = settings.includeMic;
$("includeMic").onchange = () => save({ includeMic: $("includeMic").checked });
for (const { code, name } of byName(SPOKEN_LANGUAGES)) {
  const box = make("input", { type: "checkbox", checked: settings.spokenLanguages.includes(code) });
  box.onchange = () =>
    save({ spokenLanguages: box.checked ? [...settings.spokenLanguages, code] : settings.spokenLanguages.filter((c) => c !== code) });
  $("spoken").append(make("label", { className: "check" }, box, name));
}
$("accept").onclick = () => save({ acceptedNotice: true });

function setState(next, text) {
  [state, statusText] = [next, text];
  render();
}
function problem(text) {
  $("alert").hidden = !text;
  $("alert").textContent = text ?? "";
}

function render() {
  const idle = state === "idle";
  $("status").dataset.status = state;
  $("status-text").textContent = statusText;
  $("notice").hidden = settings.acceptedNotice;
  $("toggle").hidden = !settings.acceptedNotice;
  $("toggle").disabled = Boolean(stopping) || (state === "busy" && !session);
  $("toggle").textContent = session ? "Stop captions" : "Start captions";
  $("float").hidden = !session || !globalThis.documentPictureInPicture;
  for (const id of ["provider", "speechLanguage", "includeMic"]) $(id).disabled = !idle;
  for (const box of $("spoken").querySelectorAll("input")) box.disabled = !idle;
  $("targetLanguage").disabled = state === "busy";
  for (const node of document.querySelectorAll("[data-provider]")) node.hidden = node.dataset.provider !== settings.provider;
}

/** Downloads what is missing. Returns true when nothing was, so the click can still be used to choose a tab. */
async function prepare(wanted) {
  let downloaded = false;
  const progress = (text) => {
    downloaded = true;
    setState("busy", text);
  };
  if (wanted.provider === "whisper" && !wanted.whisperDownloaded[wanted.whisperModel]) {
    progress("Starting the Whisper download…");
    const engine = new WhisperEngine();
    try {
      const { seconds } = await engine.load(wanted.whisperModel, ({ loaded, total }) =>
        progress(loaded < total ? `Downloading Whisper: ${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB` : "Preparing the graphics card…"));
      await save({ whisperDownloaded: { ...settings.whisperDownloaded, [wanted.whisperModel]: true } });
      if (seconds > 3) {
        problem(
          `Whisper takes about ${seconds.toFixed(0)} s per sentence here, which is too slow for live captions. If this computer has a second graphics card, ` +
            "set Chrome to High performance in Windows Settings > System > Display > Graphics, then restart Chrome.",
        );
      }
    } finally {
      engine.close();
    }
  }
  const left = await downloadMissing(wanted, progress);
  return !downloaded && !left;
}

$("targetLanguage").onchange = async () => {
  const wanted = { ...settings, targetLanguage: $("targetLanguage").value };
  const [before, text] = [state, statusText];
  problem(null);
  try {
    await downloadMissing(wanted, (t) => setState("busy", t));
    await save({ targetLanguage: wanted.targetLanguage });
    await session?.setTarget(wanted.targetLanguage);
  } catch (error) {
    $("targetLanguage").value = settings.targetLanguage;
    problem(error.message);
  }
  // Captions may have stopped during the download, and then the page already shows that.
  if (state === "busy" && !stopping) setState(session ? before : "idle", session ? text : "Ready");
};

// ---------- Start and stop ----------

$("toggle").onclick = () => (session ? stop() : start());

async function start() {
  problem(null);
  try {
    if (!(await prepare(settings))) {
      setState("idle", "Downloaded. Press Start captions again.");
      return;
    }
    setState("busy", "Choose the tab of your meeting…");
    const stream = await chooseTab();
    const meeting = { id: crypto.randomUUID(), title: "Meeting", startedAt: Date.now(), provider: settings.provider };
    const mine = (session = new CaptionSession({
      settings: { ...settings },
      Provider: PROVIDERS[settings.provider],
      translator: new ChromeTranslator(),
      emit: onEvent,
      onFatal: (error) => stop(error.message),
    }));
    capture = new AudioCapture({
      onBlock: (block) => mine.push(block),
      onEnded: () => stop("The meeting's tab is no longer shared, so captions stopped."),
    });
    capture.tabStream = stream; // so that stop() releases it even if the next steps fail
    liveId = meeting.id;
    recent.length = 0;
    await createSession(meeting);
    await show(liveId);
    setState("busy", settings.provider === "whisper" ? "Loading Whisper…" : "Starting…");
    await capture.attach(stream, { play: false });
    if (settings.includeMic) {
      await capture.enableMic().catch(() => {
        throw new Error("Chrome has not allowed the microphone. Allow it, or turn off Caption my microphone too.");
      });
    }
    await mine.start();
  } catch (error) {
    if (stopping) return; // Stop was pressed while it was starting
    if (session) {
      await stop(error.message);
      return;
    }
    if (error.name !== "NotAllowedError") problem(error.message); // that one means the choice was cancelled
    setState("idle", "Ready");
  }
}

async function chooseTab() {
  const controller = new CaptureController();
  controller.setFocusBehavior("no-focus-change"); // stay here, where Float captions is, instead of jumping to the meeting
  const stream = await navigator.mediaDevices.getDisplayMedia({
    controller,
    video: { displaySurface: "browser" }, // Chrome offers sound only together with a picture
    audio: { suppressLocalAudioPlayback: false },
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
    systemAudio: "exclude",
    monitorTypeSurfaces: "exclude",
  });
  for (const track of stream.getVideoTracks()) {
    track.stop(); // the picture is never used
    stream.removeTrack(track);
  }
  if (!stream.getAudioTracks().length) {
    throw new Error("That choice has no sound. Press Start captions again, choose a Chrome tab, and turn on Also share tab audio.");
  }
  return stream;
}

function stop(reason = null) {
  stopping ??= (async () => {
    const [oldCapture, oldSession, id] = [capture, session, liveId];
    if (!oldSession) return;
    setState("busy", "Finishing…");
    await oldCapture?.stop();
    await oldSession.stop(); // the last captions still arrive here
    if (id) await endSession(id);
    capture = session = liveId = null;
    partials.clear();
    float?.close();
    problem(reason);
    await show(shownId);
  })()
    .catch((error) => problem(error.message))
    .finally(() => {
      stopping = null;
      setState("idle", "Ready");
    });
  return stopping;
}

addEventListener("beforeunload", (event) => {
  if (session) event.preventDefault();
});

function onEvent(event) {
  const id = liveId;
  if (event.type === "status") {
    if (stopping) return;
    if (event.status === "live") setState("live", "Captions are on");
    else setState("busy", event.message);
  } else if (event.type === "partial") {
    if (event.text) partials.set(event.channel, event);
    else partials.delete(event.channel);
    renderPartials();
  } else if (event.type === "final") {
    const { utterance } = event;
    partials.delete(utterance.channel);
    appendUtterance(id, utterance).catch(storageProblem);
    if (shownId === id) {
      utterances.set(utterance.id, utterance);
      const item = line(utterance);
      item.classList.add("new");
      $("lines").append(item);
      renderActions();
    }
    recent.push(utterance);
    renderPartials();
  } else if (event.type === "translation") {
    setTranslation(id, event).catch(storageProblem);
    const translation = { language: event.language, text: event.text, error: event.error };
    const inFloat = recent.find((u) => u.id === event.id);
    if (inFloat) inFloat.translation = translation;
    const utterance = shownId === id && utterances.get(event.id);
    if (utterance) {
      utterance.translation = translation;
      document.getElementById(`u-${event.id}`)?.replaceChildren(...line(utterance).childNodes); // keeps the bubble, and its movement
    }
    renderFloat();
  }
  follow();
}
const storageProblem = (error) => problem(`Captions are not being saved: ${error.message}`);

// ---------- Transcript ----------

const scroller = $("scroller");
let following = true;
scroller.onscroll = () => (following = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60);
function follow() {
  if (following) scroller.scrollTop = scroller.scrollHeight;
}

function line(u) {
  const item = make("li", { id: `u-${u.id}` });
  if (u.kind === "gap") {
    item.className = "gap";
    item.textContent = u.text;
    return item;
  }
  const meta = make("div", { className: "meta" }, make("b", { textContent: u.speaker }), make("span", { textContent: formatTime(u.start) }));
  if (u.language) meta.append(make("span", { textContent: languageName(u.language) }));
  const original = make("div", { className: "text", dir: "auto", lang: u.language ?? "", textContent: u.text });
  item.append(meta, original);
  if (u.translation?.text) {
    original.className = "text original";
    item.append(make("div", { className: "translation", dir: "auto", lang: u.translation.language, textContent: u.translation.text }));
  } else if (u.translation?.error) {
    item.append(make("div", { className: "failed", textContent: u.translation.error }));
  }
  return item;
}

function renderPartials() {
  const visible = shownId === liveId ? [...partials.values()] : [];
  $("partials").replaceChildren(
    ...visible.map((p) =>
      make("li", {}, make("div", { className: "meta" }, make("b", { textContent: p.speaker })), make("div", { dir: "auto", textContent: p.text }))),
  );
  $("empty").hidden = utterances.size > 0 || visible.length > 0;
  renderFloat();
}

function renderActions() {
  $("actions").hidden = $("prompt-hint").hidden = !utterances.size;
}

async function show(id) {
  sessions = await listSessions();
  const found = sessions.find((s) => s.id === id) ?? null;
  const loaded = found ? await loadTranscript(found) : [];
  shownId = found?.id ?? null;
  utterances = new Map(loaded.map((u) => [u.id, u]));
  $("lines").replaceChildren(...loaded.map(line));
  $("sessions").hidden = !sessions.length;
  $("sessions").replaceChildren(
    ...sessions.map((s) => {
      const when = new Date(s.startedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      return new Option(when, s.id, false, s.id === shownId);
    }),
  );
  renderPartials();
  renderActions();
  following = true;
  follow();
}
$("sessions").onchange = () => show($("sessions").value);

// ---------- Floating captions ----------

$("float").onclick = async () => {
  if (float) {
    float.close();
    return;
  }
  try {
    float = await documentPictureInPicture.requestWindow({ width: 640, height: 220 });
  } catch (error) {
    problem(`Chrome could not open the floating window: ${error.message}`);
    return;
  }
  const page = float.document;
  page.title = "Captions";
  page.documentElement.lang = "en";
  for (const { href } of document.querySelectorAll('link[rel="stylesheet"]')) {
    page.head.append(Object.assign(page.createElement("link"), { rel: "stylesheet", href }));
  }
  page.body.className = "float";
  float.addEventListener("pagehide", () => {
    float = null;
    $("float").textContent = "Float captions over other windows";
  });
  $("float").textContent = "Close floating captions";
  renderFloat();
};

function renderFloat() {
  recent.splice(0, recent.length - 2);
  if (!float) return;
  const items = recent
    .filter((u) => u.kind !== "gap")
    .map((u) =>
      u.translation?.text
        ? make("p", { dir: "auto" }, make("span", { className: "original", textContent: u.text }), u.translation.text)
        : make("p", { dir: "auto", textContent: u.text }));
  items.push(...[...partials.values()].map((p) => make("p", { className: "partial", dir: "auto", textContent: p.text })));
  float.document.body.replaceChildren(...(items.length ? items : [make("p", { className: "partial", textContent: "Listening…" })]));
}

// ---------- Export ----------

let toastTimer;
async function copy(text) {
  await navigator.clipboard.writeText(text);
  $("toast").textContent = "Copied";
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 1800);
}
const shown = () => sessions.find((s) => s.id === shownId);
$("copy").onclick = () => copy(transcriptText([...utterances.values()]));
$("prompt").onclick = () => copy(notesPrompt(shown(), transcriptText([...utterances.values()], { translations: false })));
$("save").onclick = () => {
  const url = URL.createObjectURL(new Blob([transcriptText([...utterances.values()])], { type: "text/plain;charset=utf-8" }));
  make("a", { href: url, download: fileName(shown(), "transcript", "txt") }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
$("delete").onclick = async () => {
  if (shownId === liveId) {
    problem("Stop captions before deleting this transcript.");
    return;
  }
  if (!confirm("Delete this transcript? This cannot be undone.")) return;
  await deleteSession(shownId);
  await show((await listSessions())[0]?.id);
};

// ---------- Can this browser do it? ----------

const supported =
  navigator.mediaDevices?.getDisplayMedia && globalThis.Translator && globalThis.SpeechRecognition && "processLocally" in SpeechRecognition.prototype;
if (!supported) {
  $("unsupported").hidden = false;
  $("unsupported").textContent = "This needs Google Chrome 139 or newer on a computer. It does not work on phones or in this browser.";
  $("app").hidden = true;
}
render();
await show((await listSessions())[0]?.id);
document.documentElement.dataset.ready = "true";
