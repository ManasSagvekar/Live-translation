import { loadSettings, saveSettings, missingSetup } from "../lib/settings.js";
import { appendUtterance, createSession, deleteSession, endSession, setTranslation } from "../lib/transcript-store.js";
import { cleanLine, isOwnPage } from "../lib/safety.js";
import { TARGET_LANGUAGES, byName } from "../lib/languages.js";

// Live state is in storage.session because Chrome can stop this worker at any
// time. The side panel reads it and follows changes.
const IDLE = { status: "idle", tabId: null, origin: null, sessionId: null, message: null, error: null, heard: {} };
const getLive = async () => ({ ...IDLE, ...(await chrome.storage.session.get("live")).live });
let liveQueue = Promise.resolve();
/** Changes run one at a time. `patch` may be a function of the current state; a falsy result changes nothing. */
function setLive(patch) {
  liveQueue = liveQueue.then(async () => {
    const current = await getLive();
    const change = typeof patch === "function" ? patch(current) : patch;
    if (!change) return;
    const live = { ...current, ...change };
    await chrome.storage.session.set({ live });
    const on = !["idle", "stopping"].includes(live.status);
    chrome.action.setBadgeText({ text: on ? "ON" : "" });
    chrome.action.setBadgeBackgroundColor({ color: "#FFD447" });
  });
  return liveQueue;
}

// Keeps API keys out of reach of content scripts, which run inside web pages.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

// Clicking the icon opens the panel. It also grants activeTab, without which
// Chrome refuses to capture the tab. A click inside the panel does not grant it.
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }); // must run before any await
  // A click is also a fresh chance to fix things, so clear an old error.
  setLive((live) => live.status === "idle" && live.error && { error: null });
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-captions") return;
  const { status } = await getLive();
  if (status !== "idle") await stop();
  else if ((await loadSettings()).acceptedNotice) await start(tab);
  else await setLive({ error: "Read the notice in the side panel first." });
});

async function hasOffscreen() {
  return (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length > 0;
}

async function toOffscreen(message) {
  const reply = await chrome.runtime.sendMessage({ target: "offscreen", ...message });
  if (!reply?.ok) throw new Error(reply?.error ?? "The audio recorder did not respond.");
}

function explainCaptureError(message) {
  if (/not been invoked|activeTab/i.test(message)) {
    return "Chrome needs your permission for this tab. Click the Meeting Captions icon in the toolbar, then press Start.";
  }
  if (/active stream/i.test(message)) return "Another extension is already capturing this tab. Stop it and try again.";
  if (/Chrome pages|cannot be captured/i.test(message)) return "Chrome does not allow capturing this page. Switch to your meeting tab.";
  return message;
}

const originOf = (tab) => (tab.url ? new URL(tab.url).origin : null);

let starting = false;

async function start(tab) {
  if (starting || (await getLive()).status !== "idle") return;
  starting = true;
  let session;
  try {
    const settings = await loadSettings();
    const missing = missingSetup(settings);
    if (missing) throw new Error(missing);

    if (!(await hasOffscreen())) {
      await chrome.offscreen.createDocument({
        url: "offscreen/offscreen.html",
        reasons: ["USER_MEDIA"],
        justification: "Capture meeting audio for live captions and keep it audible.",
      });
    }
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    session = {
      id: crypto.randomUUID(),
      title: cleanLine(tab.title, 200) || "Meeting",
      startedAt: Date.now(),
      provider: settings.provider,
    };
    await createSession(session);
    await setLive({ ...IDLE, status: "connecting", tabId: tab.id, origin: originOf(tab), sessionId: session.id });
    if (settings.showOverlay) await showOverlay(tab.id).catch(console.warn);
    await toOffscreen({ type: "start", streamId, settings });
  } catch (error) {
    const live = await getLive();
    if (session && live.sessionId === session.id && ["idle", "stopping"].includes(live.status)) return; // the user pressed Stop while it was starting
    await stop(explainCaptureError(error.message));
  } finally {
    starting = false;
  }
}

async function stop(error = null) {
  const live = await getLive();
  if (live.status === "stopping") return;
  if (live.status !== "idle") await setLive({ status: "stopping", message: null });
  if (await hasOffscreen()) {
    // Waits for the last captions before the recorder goes away.
    await toOffscreen({ type: "stop" }).catch(console.warn);
    await chrome.offscreen.closeDocument().catch(() => {});
  }
  if (live.status !== "idle") await endSession(live.sessionId);
  if (live.tabId !== null) toOverlay(live.tabId, { type: "overlay-remove" });
  // Keep the session id so the panel goes on showing the finished transcript.
  await setLive({ status: "idle", tabId: null, message: null, error, heard: {} });
}

const toOverlay = (tabId, message) => chrome.tabs.sendMessage(tabId, message).catch(() => {});

async function showOverlay(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content/overlay.js"] });
  const { fontSize, overlayBox, targetLanguage } = await loadSettings();
  const { status, message } = await getLive();
  await toOverlay(tabId, { type: "overlay-init", status: { status, message }, fontSize, overlayBox, targetLanguage, languages: byName(TARGET_LANGUAGES) });
}

async function setOverlay(on) {
  await saveSettings({ showOverlay: on });
  const { tabId } = await getLive();
  if (tabId === null) return;
  if (on) await showOverlay(tabId);
  else toOverlay(tabId, { type: "overlay-remove" });
}

async function setTarget(language) {
  const previous = (await loadSettings()).targetLanguage;
  await saveSettings({ targetLanguage: language });
  const settings = await loadSettings();
  const live = await getLive();
  const missing = missingSetup(settings);
  if (live.tabId === null) return;
  if (missing) {
    await saveSettings({ targetLanguage: previous });
    toOverlay(live.tabId, { type: "overlay-target", language: previous });
    await setLive({ error: missing });
    return;
  }
  await setLive({ error: null });
  toOverlay(live.tabId, { type: "overlay-target", language });
  await toOffscreen({ type: "set-target", settings });
}

async function setMic(on) {
  await saveSettings({ includeMic: on });
  if ((await getLive()).tabId === null) return;
  try {
    await toOffscreen({ type: "set-mic", on });
    await setLive({ error: null });
  } catch (error) {
    await saveSettings({ includeMic: false });
    await setLive({ error: error.message });
  }
}

async function setFontSize(fontSize) {
  await saveSettings({ fontSize });
  const { tabId } = await getLive();
  if (tabId !== null) toOverlay(tabId, { type: "overlay-font", fontSize });
}

async function onCaptionEvent(event) {
  const live = await getLive();
  if (live.tabId !== null) toOverlay(live.tabId, { type: "overlay-event", event });
  if (event.type === "status") {
    await setLive(({ status }) => !["idle", "stopping"].includes(status) && { status: event.status, message: event.message ?? null });
  } else if (event.type === "final") {
    await appendUtterance(live.sessionId, event.utterance).catch(reportStorageError);
  } else if (event.type === "translation") {
    await setTranslation(live.sessionId, event).catch(reportStorageError);
  } else if (event.type === "language") {
    // The language Detect automatically hears on each channel, for the side panel.
    const { channel, speaker, language, state } = event;
    await setLive((current) => current.status !== "idle" && { heard: { ...current.heard, [channel]: { speaker, language, state } } });
  }
}

const reportStorageError = (error) =>
  setLive({ error: `Captions are not being saved: ${error.message} Delete old transcripts to free space.` });

const fromExtensionPage = {
  async start({ tabId }) {
    await start(await chrome.tabs.get(tabId));
  },
  stop: () => stop(),
  "set-target": ({ language }) => setTarget(language),
  "set-mic": ({ on }) => setMic(on),
  "set-overlay": ({ on }) => setOverlay(on),
  "set-font": ({ fontSize }) => setFontSize(fontSize),
  "delete-session": ({ id }) => deleteSession(id),
  "caption-event": ({ event }) => onCaptionEvent(event),
  "capture-ended": ({ error }) => stop(error),
};
let overlayChanges = [];
// The overlay lives in a web page, so it may only change how captions look and read.
const fromOverlay = {
  "set-target": ({ language }) => {
    if (language !== "" && !TARGET_LANGUAGES.includes(language)) return;
    // Each change can open a new paid session, so a tampered page must not be able to make many.
    const now = Date.now();
    overlayChanges = overlayChanges.filter((time) => now - time < 60_000);
    if (overlayChanges.length >= 5) return setLive({ error: "Too many language changes from the caption box. Use the side panel, or wait a minute." });
    overlayChanges.push(now);
    return setTarget(language);
  },
  "set-overlay": () => setOverlay(false),
  "set-font": ({ fontSize }) => setFontSize(Math.min(48, Math.max(14, Number(fontSize) || 22))),
  "save-overlay-box": ({ box }) =>
    saveSettings({ overlayBox: Object.fromEntries(["left", "top", "width", "height"].map((k) => [k, Number(box[k]) || 0])) }),
};

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target === "offscreen") return;
  const trusted = isOwnPage(sender);
  const handlers = trusted ? fromExtensionPage : fromOverlay;
  if (!Object.hasOwn(handlers, message.type)) return;
  const run = async () => {
    // Only the caption box in the meeting being captured counts, not a script in another tab or frame.
    if (!trusted && (sender.frameId !== 0 || sender.tab?.id !== (await getLive()).tabId)) return;
    await handlers[message.type](message);
  };
  run()
    .catch((error) => setLive({ error: error.message }))
    .finally(() => respond());
  return true;
});

chrome.tabs.onUpdated.addListener(async (tabId, { status }, tab) => {
  const live = await getLive();
  if (live.tabId !== tabId || !status) return;
  // Capture follows the tab wherever it goes, so end it when the tab leaves the meeting's
  // site. Chrome hides the address then, because the permission was for that site only.
  if (live.origin && originOf(tab) !== live.origin) {
    await stop("Captions stopped because the tab left the meeting site.");
    return;
  }
  // Reloading the meeting page removes the overlay but not the capture, so put it back.
  if (status === "complete" && (await loadSettings()).showOverlay) await showOverlay(tabId).catch(() => {});
});

// If the recorder died with the state still saying "live", say so instead of looking active.
(async () => {
  const live = await getLive();
  if (live.status !== "idle" && !starting && !(await hasOffscreen())) {
    if (live.sessionId) await endSession(live.sessionId);
    await setLive({ status: "idle", tabId: null, message: null, error: "Captions stopped unexpectedly. Press Start to continue." });
  }
})();
