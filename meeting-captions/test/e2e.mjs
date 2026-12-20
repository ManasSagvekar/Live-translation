// Runs the real extension in the installed Chrome against local stand-ins for
// Gladia, Deepgram and Anthropic. Uses a throwaway profile. No keys needed.
//   node test/e2e.mjs [gladia|deepgram]
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import { WebSocketServer } from "ws";
import { testCopy } from "./prepare.mjs";

const which = process.argv[2] ?? "gladia";
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const until = async (label, check, ms = 12_000) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await Promise.race([check(), sleep(3000).then(() => Promise.reject(new Error("the check itself hung")))]);
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await sleep(100);
  }
  throw new Error(`Timed out: ${label}. Last value: ${last?.stack ?? JSON.stringify(last)}`);
};
const step = (text) => console.log(`[${which}] ok: ${text}`);

// ---------- Stand-in services ----------

const NOTES = {
  title: "Launch planning",
  summary: "The team agreed to launch on Friday.",
  decisions: ["Launch on Friday"],
  actionItems: [{ task: "Update the website", owner: "You", due: "Thursday" }],
  openQuestions: ["Who writes the announcement?"],
};
const seen = { inits: [], claude: [], audio: [], sockets: [] };
let port;

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
const http = createServer(async (request, response) => {
  if (request.method === "OPTIONS") return response.writeHead(204, { ...cors, "Access-Control-Allow-Headers": request.headers["access-control-request-headers"] ?? "*" }).end();
  let body = "";
  for await (const chunk of request) body += chunk;
  const json = (status, value) => response.writeHead(status, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify(value));

  if (request.url === "/meeting") {
    response.writeHead(200, {
      "Content-Type": "text/html",
      // As strict as Google Meet about scripts and styles.
      "Content-Security-Policy": "require-trusted-types-for 'script'; style-src 'self'",
    });
    return response.end(`<!doctype html><title>Weekly sync</title><h1>Meeting page</h1><button id="leave">Leave call</button>`);
  }
  if (request.url === "/v2/live") {
    if (request.headers["x-gladia-key"] !== "gladia-key") return json(401, { message: "Unauthorized" });
    seen.inits.push(JSON.parse(body));
    return json(201, { id: "s", url: `ws://localhost:${port}/gladia?n=${seen.inits.length}` });
  }
  if (request.url.startsWith("/v1/messages")) {
    const call = JSON.parse(body);
    seen.claude.push({ ...call, headers: request.headers });
    const text = call.stream ? JSON.stringify(NOTES) : "Good morning everyone";
    const message = { id: "m", type: "message", role: "assistant", model: call.model, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!call.stream) return json(200, { ...message, stop_reason: "end_turn", content: [{ type: "text", text }] });
    response.writeHead(200, { ...cors, "Content-Type": "text/event-stream" });
    const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    event("message_start", { message: { ...message, stop_reason: null, content: [] } });
    event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    event("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
    event("content_block_stop", { index: 0 });
    event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
    event("message_stop", {});
    return response.end();
  }
  json(404, {});
});
const sockets = new WebSocketServer({ server: http, handleProtocols: (p) => [...p][0] });
sockets.on("connection", (socket, request) => {
  const record = { url: request.url, protocol: request.headers["sec-websocket-protocol"], bytes: 0, peak: 0, socket };
  seen.sockets.push(record);
  socket.on("message", (data, binary) => {
    if (binary) {
      record.bytes += data.length;
      for (let i = 0; i + 1 < data.length; i += 2) record.peak = Math.max(record.peak, Math.abs(data.readInt16LE(i)));
    } else if (/stop_recording|CloseStream/.test(String(data))) socket.close(1000);
  });
});
http.listen(0, "127.0.0.1"); // this computer only, not the network
await once(http, "listening");
port = http.address().port;

const say = {
  gladia(text, language, { id = "00-1", isFinal = true, translation } = {}) {
    const { socket } = seen.sockets.at(-1);
    const utterance = { start: 0.5, end: 2, channel: 0, text, language, words: [] };
    socket.send(JSON.stringify({ type: "transcript", data: { id, is_final: isFinal, utterance } }));
    if (translation) {
      socket.send(JSON.stringify({ type: "translation", error: null, data: { utterance_id: id, utterance, original_language: language, target_language: "en", translated_utterance: { ...utterance, text: translation } } }));
    }
  },
  deepgram(text, language, { isFinal = true } = {}) {
    const words = text.split(" ").map((w, i) => ({ word: w, punctuated_word: w, speaker: 0, language, start: i, end: i + 1 }));
    seen.sockets.at(-1).socket.send(JSON.stringify({ type: "Results", channel_index: [0, 1], start: 0.5, duration: 1.5, is_final: isFinal, speech_final: isFinal, channel: { alternatives: [{ transcript: text, languages: [language], words }] } }));
  },
}[which];

// ---------- Browser ----------

const copy = testCopy();
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  pipe: true,
  enableExtensions: [copy.dir],
  // --mute-audio, a Puppeteer default, also silences tab capture. The test tone is nearly inaudible instead.
  ignoreDefaultArgs: ["--mute-audio"],
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream"],
});
const problems = [];
try {
  const extension = await until("extension loads", async () => [...(await browser.extensions()).values()][0]);
  const worker = await (await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(extension.id))).worker();
  await browser.defaultBrowserContext().overridePermissions(`chrome-extension://${extension.id}`, ["microphone"]);
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`http://localhost:${port}/meeting`);
  await page.evaluate(() => {
    const context = new AudioContext();
    const tone = new OscillatorNode(context, { frequency: 440 });
    tone.connect(new GainNode(context, { gain: 0.005 })).connect(context.destination);
    tone.start();
  });

  // The panel is opened in its own tab so it can be driven; it is the same page.
  const panel = await browser.newPage();
  panel.on("pageerror", (e) => problems.push(`panel: ${e.message}`));
  await panel.setViewport({ width: 380, height: 820 });
  await panel.goto(`chrome-extension://${extension.id}/sidepanel/sidepanel.html`);
  const text = (selector) => panel.$eval(selector, (n) => n.textContent);
  const live = () => worker.evaluate(async () => (await chrome.storage.session.get("live")).live ?? {});
  const shot = async (target, name) => {
    if (!shots) return;
    await target.bringToFront(); // headless Chrome can stall when photographing a hidden tab
    await target.screenshot({ path: `${shots}/${which}-${name}.png` });
  };
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.title === "Weekly sync" || t.url?.includes("/meeting"))?.id ?? (await chrome.tabs.query({ index: 1 }))[0].id);
  const start = () => panel.evaluate((id) => chrome.runtime.sendMessage({ type: "start", tabId: id }), tabId);

  await until("first run", async () => (await text("#toggle")) === "Start captions");
  await sleep(300);
  assert.ok(await panel.$eval("#notice", (n) => n.checkVisibility()) && !(await panel.$eval("#toggle", (n) => n.checkVisibility())));
  await panel.click("#accept");
  await until("the notice goes away", () => panel.$eval("#toggle", (n) => n.checkVisibility()));
  step("the consent notice comes before the first start");
  assert.equal(await text("#alert-text"), ""); // the default service is free
  await shot(panel, "1-first-run");
  step("first run is ready without a key");
  await panel.evaluate(() => chrome.storage.local.set({ settings: { provider: "gladia", acceptedNotice: true } }));
  await until("missing key message", async () => /API key in Settings/.test(await text("#alert-text")));
  step("a service that needs a key asks for it");

  await panel.evaluate(
    (settings) => chrome.storage.local.set({ settings }),
    {
      acceptedNotice: true, provider: which, gladiaKey: "gladia-key", deepgramKey: "deepgram-key", anthropicKey: "anthropic-key", targetLanguage: "en",
      endpoints: { gladia: `http://localhost:${port}`, deepgram: `ws://localhost:${port}`, anthropic: `http://localhost:${port}` },
    },
  );
  await start();
  assert.match((await live()).error, /Click the Meeting Captions icon/);
  step("starting without clicking the icon explains what to do");

  await page.bringToFront();
  await page.triggerExtensionAction(extension);

  // Chrome mutes a captured tab, so the recorder has to play it back. Open the recorder
  // early to listen in on whatever it connects straight to the speakers.
  await worker.evaluate(() => chrome.offscreen.createDocument({ url: "offscreen/offscreen.html", reasons: ["USER_MEDIA"], justification: "test" }));
  const recorder = await (await browser.waitForTarget((t) => t.type() === "background_page" && t.url().endsWith("/offscreen/offscreen.html"), { timeout: 5000 })).createCDPSession();
  await recorder.send("Runtime.evaluate", {
    expression: `{
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (to, ...rest) {
        if (this instanceof MediaStreamAudioSourceNode && to instanceof AudioDestinationNode) {
          const { context } = this;
          const meter = context.createAnalyser();
          connect.call(this, meter);
          globalThis.probe = () => {
            const data = new Float32Array(meter.fftSize);
            meter.getFloatTimeDomainData(data);
            return { state: context.state, sampleRate: context.sampleRate, peak: Math.max(...data) };
          };
        }
        return connect.call(this, to, ...rest);
      };
    }`,
  });
  await start();
  await until("live", async () => {
    const state = await live();
    if (state.error) throw new Error(state.error);
    return state.status === "live";
  }, 6000);
  await until("audio arrives", () => seen.sockets.at(-1).bytes > 32_000);
  assert.ok(seen.sockets.at(-1).peak > 100, `tab audio should not be silent, peak ${seen.sockets.at(-1).peak}`);
  const before = seen.sockets.at(-1).bytes;
  await sleep(2000);
  const rate = (seen.sockets.at(-1).bytes - before) / 2 / 2;
  assert.ok(rate > 13_000 && rate < 19_000, `expected about 16000 samples/s, got ${rate}`);
  step(`tab audio reaches the speech service (peak ${seen.sockets.at(-1).peak}, ${Math.round(rate)} samples/s)`);

  const played = await until("playback", async () => {
    const { result } = await recorder.send("Runtime.evaluate", { returnByValue: true, expression: "globalThis.probe()" });
    return result.value?.peak > 0.001 && result.value;
  });
  assert.equal(played.state, "running");
  assert.ok(played.sampleRate >= 44_100);
  step(`the meeting is played back to the user while captured (${played.sampleRate} Hz)`);

  const overlayText = async () => {
    const client = await page.createCDPSession();
    const { root } = await client.send("DOM.getDocument", { depth: -1, pierce: true });
    await client.detach();
    const collect = (n) => (n.nodeValue ?? "") + [...(n.children ?? []), ...(n.shadowRoots ?? [])].map(collect).join(" ");
    return collect(root);
  };
  await until("overlay", async () => /Listening/.test(await overlayText()));
  say("buenos días", "es", { isFinal: false });
  await until("partial", async () => /buenos días/.test(await text("#partials")) && /buenos días/.test(await overlayText()));
  say("Buenos días a todos.", "es", { translation: "Good morning everyone" });
  await until("translation", async () => /Good morning everyone/.test(await text("#lines")) && /Good morning everyone/.test(await overlayText()));
  assert.equal((await text("#partials")).trim(), "");
  say("أهلا وسهلا بكم.", "ar", { id: "00-2", translation: "Good morning everyone" });
  await until("second line", async () => (await panel.$$("#lines li")).length === 2);
  step("partial, final and translated captions show in the panel and on the page");
  await shot(page, "2-overlay");
  await shot(panel, "3-live");

  if (which === "gladia") {
    assert.equal(seen.inits[0].realtime_processing.translation_config.target_languages[0], "en");
    assert.equal(seen.claude.length, 0);
  } else {
    assert.equal(seen.sockets[0].protocol.replaceAll(" ", ""), "token,deepgram-key");
    assert.equal(seen.claude[0].model, "claude-haiku-5-5");
    assert.match(await text("#lines"), /Speaker 1/);
  }

  const atSwitch = seen.sockets.at(-1).bytes;
  await worker.evaluate(() => chrome.tabs.create({ url: "about:blank" }));
  await sleep(1500);
  assert.ok(seen.sockets.at(-1).bytes - atSwitch > 32_000, "audio should continue in the background");
  step("captions continue while another tab is in front");

  const connections = seen.sockets.length;
  seen.sockets.at(-1).socket.terminate();
  await until("new connection", () => seen.sockets.length === connections + 1);
  await until("reconnect", async () => seen.sockets.length === connections + 1 && (await live()).status === "live" && seen.sockets.at(-1).bytes > 0);
  step("a dropped connection recovers by itself");

  await page.reload();
  await until("overlay after reload", async () => /Hide/.test(await overlayText()));
  step("the overlay returns after the meeting page reloads");

  await panel.evaluate(() => chrome.runtime.sendMessage({ type: "set-mic", on: true }));
  await until("two channels", async () => (await live()).status === "live" && (which === "gladia" ? seen.inits.at(-1).channels === 2 : /channels=2/.test(seen.sockets.at(-1).url)));
  assert.equal((await live()).error, null);
  step("the microphone joins mid-meeting as a second channel");

  await panel.evaluate(() => chrome.runtime.sendMessage({ type: "stop" }));
  await until("stopped", async () => (await live()).status === "idle");
  assert.equal((await live()).error, null);
  assert.doesNotMatch(await overlayText(), /Hide/);
  assert.equal(await worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length), 0);
  step("stopping releases the recorder and removes the overlay");

  await panel.reload();
  await until("saved transcript", async () => /Buenos días a todos/.test(await text("#lines")) && /Good morning everyone/.test(await text("#lines")));
  step("the transcript and translations are saved");

  await panel.bringToFront();
  await panel.click("#tab-notes");
  await panel.click("#generate");
  await until("notes", async () => /Update the website \(You, due Thursday\)/.test(await text("#notes")));
  const call = seen.claude.at(-1);
  assert.equal(call.model, "claude-sonnet-5-5");
  assert.equal(call.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.match(call.messages[0].content, /Buenos días a todos/);
  await shot(panel, "4-notes");
  step("notes are generated from the transcript");

  const options = await browser.newPage();
  options.on("pageerror", (e) => problems.push(`options: ${e.message}`));
  await options.setViewport({ width: 900, height: 1100 });
  await options.goto(`chrome-extension://${extension.id}/options/options.html`);
  await until("options", () => options.$eval("#spoken", (n) => n.children.length > 30));
  await shot(options, "5-options");

  await page.bringToFront();
  await start();
  await until("second meeting", async () => (await live()).status === "live");
  await page.close();
  await until("stop on tab close", async () => (await live()).status === "idle");
  assert.equal((await live()).error, null);
  step("closing the meeting tab ends captions cleanly");

  if (which === "gladia") {
    const next = await browser.newPage();
    await next.goto(`http://localhost:${port}/meeting`);
    await next.triggerExtensionAction(extension);
    await panel.evaluate(async () => {
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({ settings: { ...settings, gladiaKey: "wrong" } });
    });
    const id = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
    await panel.evaluate((tabId) => chrome.runtime.sendMessage({ type: "start", tabId }), id);
    assert.equal((await live()).error, "Gladia rejected the API key.");
    assert.equal((await live()).status, "idle");
    step("a wrong key is reported in plain words");
  }
  assert.deepEqual(problems, []);
  console.log(`[${which}] all passed`);
} catch (error) {
  console.error(`[${which}] FAILED`, error, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
  http.closeAllConnections();
  http.close();
  copy.remove();
}
