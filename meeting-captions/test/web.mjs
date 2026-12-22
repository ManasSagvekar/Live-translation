// Runs the built website in real Chrome with the headers from vercel.json, and
// captions another tab with real speech recognition.
//   node test/web.mjs [--whisper]     SHOTS=<folder> for pictures, SITE=https://... to test the live site
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import { SCRIPT, captionsMatch, makeVoices } from "../demo/voices.mjs";
import "../scripts/build-web.mjs";

const provider = process.argv.includes("--whisper") ? "whisper" : "chrome";
const shots = process.env.SHOTS;
const TAB = "Weekly sync, test meeting";
const step = (text) => console.log(`[web, ${provider}] ok: ${text}`);
const until = async (label, check, ms = 15_000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    try {
      if ((last = await check())) return last;
    } catch (error) {
      last = error.message;
    }
  }
  throw new Error(`Timed out: ${label}. Last value: ${JSON.stringify(last)}`);
};

const temp = mkdtempSync(path.join(tmpdir(), "captions-web-"));
const voices = makeVoices(temp);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".wasm": "application/wasm" };
const headers = Object.fromEntries(JSON.parse(readFileSync("vercel.json", "utf8")).headers[0].headers.map(({ key, value }) => [key, value]));
const http = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  if (pathname === "/test-meeting") return response.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><title>${TAB}</title><h1>Meeting</h1>`);
  const voice = /^\/test-voice-([01])$/.exec(pathname);
  if (voice) return response.writeHead(200, { "Content-Type": "audio/wav" }).end(readFileSync(voices[voice[1]].file));
  try {
    const file = path.join("dist/web", path.normalize(pathname === "/" ? "/index.html" : pathname));
    const body = readFileSync(file);
    response.writeHead(200, { ...headers, "Content-Type": TYPES[path.extname(file)] ?? "text/plain" }).end(body);
  } catch {
    console.log(`      not found: ${pathname}`);
    response.writeHead(404).end();
  }
});
http.listen(4173, "127.0.0.1"); // always the same address, so the profile keeps what it downloaded
await once(http, "listening");
const here = "http://localhost:4173";
const site = process.env.SITE ?? here;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: false,
  pipe: true,
  defaultViewport: null,
  userDataDir: path.resolve("demo/.profile-web"),
  ignoreDefaultArgs: ["--mute-audio"],
  args: [
    "--window-size=1200,860",
    "--autoplay-policy=no-user-gesture-required",
    `--auto-select-tab-capture-source-by-title=${TAB}`,
    ...(provider === "whisper" ? ["--force_high_performance_gpu"] : []),
  ],
});
const problems = [];
const watchdog = setTimeout(() => {
  console.error(`[web, ${provider}] FAILED: no end after the time limit`, problems);
  browser.process()?.kill();
  process.exit(1);
}, provider === "whisper" ? 900_000 : 110_000);
try {
  const meeting = await browser.newPage();
  await meeting.goto(`${here}/test-meeting`);
  const page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("dialog", (dialog) => dialog.accept());
  const ready = () => until("the page loads", () => page.$eval("html", (n) => n.dataset.ready));
  const text = (id) => page.$eval(`#${id}`, (n) => n.textContent);
  const lines = () =>
    page.$$eval("#lines li", (items) => items.map((li) => ({ text: li.querySelector(".text")?.textContent ?? li.textContent, translation: li.querySelector(".translation")?.textContent })));
  await page.goto(site);
  await ready();
  // A clean start, but keep the flag that says Whisper is already downloaded.
  await page.evaluate(async () => {
    const { local } = await import("./lib/storage.js");
    const { settings, sessions } = await local.get(["settings", "sessions"]);
    await local.remove(["settings", "sessions"]);
    if (settings) await local.set({ settings: { whisperDownloaded: settings.whisperDownloaded, speechLanguage: "en-US" } });
    return sessions?.length;
  });
  await page.reload();
  await ready();
  assert.equal(await page.$eval("#unsupported", (n) => n.hidden), true);
  assert.equal(await page.$eval("#toggle", (n) => n.checkVisibility()), false);
  if (shots) await page.screenshot({ path: `${shots}/web-1-first.png` });
  await page.click("#accept");
  step("the consent notice comes first");

  await page.select("#provider", provider);
  if (provider === "whisper") {
    await page.evaluate(async () => {
      for (const box of document.querySelectorAll("#spoken label")) if (box.querySelector("input").checked && box.textContent !== "English") box.querySelector("input").click();
    });
  }
  // Puppeteer's select is not a real click, so the language is downloaded by the Start button.
  await page.evaluate(async () => {
    const { local } = await import("./lib/storage.js");
    const { settings } = await local.get("settings");
    await local.set({ settings: { ...settings, targetLanguage: "es", speechLanguage: "en-US" } });
  });
  await page.reload();
  await ready();

  let shown = 0;
  for (let click = 0; click < 5 && (await text("toggle")) !== "Stop captions"; click++) {
    await page.click("#toggle");
    await until("an answer to Start", async () => {
      const [status, alert] = [await text("status-text"), await text("alert")];
      if (alert) throw Object.assign(new Error(alert));
      if (/MB/.test(status) && Date.now() - shown > 15_000) console.log(`      ${status}`, (shown = Date.now()) && "");
      return /^Captions are on|again/.test(status);
    }, 600_000);
  }
  await until("captions start", async () => (await text("status-text")) === "Captions are on");
  assert.equal(await page.evaluate(() => document.hidden), false);
  step("captions start after choosing the tab, and this page stays in front");

  await page.click("#float");
  await until("the floating window", () => page.evaluate(() => documentPictureInPicture.window?.document.body.textContent.includes("Listening")));
  step("the floating window opens");

  // What happens in a real meeting: the meeting is in front and this page is hidden.
  await meeting.bringToFront();
  await until("the page is hidden", () => page.evaluate(() => document.hidden));
  await meeting.evaluate(async () => {
    const context = new AudioContext();
    const volume = new GainNode(context, { gain: 0.1 });
    volume.connect(context.destination);
    const voices = await Promise.all([0, 1].map(async (n) => context.decodeAudioData(await (await fetch(`/test-voice-${n}`)).arrayBuffer())));
    for (const buffer of voices) {
      const source = new AudioBufferSourceNode(context, { buffer });
      source.connect(volume);
      source.start(context.currentTime + 0.5);
    }
  });
  await until("everything is captioned", async () => {
    const now = await lines();
    return (captionsMatch(now.map((l) => l.text), SCRIPT) && now.every((l) => l.translation)) || Promise.reject(new Error(JSON.stringify(now)));
  }, (voices[0].seconds + 15) * 1000);
  const captions = await lines();
  step("speech in the other tab is captioned and translated while this page is hidden");
  for (const { text: said, translation } of captions) console.log(`      ${said}\n        ${translation}`);
  assert.match(await page.evaluate(() => documentPictureInPicture.window.document.body.textContent), /Wednesday/i);
  step("the floating window shows the captions");
  if (shots) {
    await page.bringToFront();
    await page.screenshot({ path: `${shots}/web-2-live.png` });
  }

  await page.bringToFront();
  await page.click("#toggle");
  await until("stopping", async () => (await text("status-text")) === "Ready");
  assert.equal(await text("alert"), "");
  assert.equal(await page.evaluate(() => documentPictureInPicture.window), null);
  const stopped = await lines(); // the last caption may arrive while it is stopping
  assert.ok(stopped.length >= captions.length);
  await page.reload();
  await ready();
  assert.deepEqual(await lines(), stopped);
  step("stopping works, and the transcript is saved");

  // The microphone: refused, then allowed. A stand-in, so the test never records the room.
  await page.evaluate(() => {
    let refuse = true;
    navigator.mediaDevices.getUserMedia = async () => {
      if (refuse) {
        refuse = false;
        throw new DOMException("Permission denied", "NotAllowedError");
      }
      const context = new AudioContext();
      const out = context.createMediaStreamDestination();
      new ConstantSourceNode(context, { offset: 0 }).connect(out);
      return (window.testMic = out.stream);
    };
  });
  await page.click("#includeMic");
  await page.click("#toggle");
  await until("a refused microphone is explained", async () => /not allowed the microphone/.test(await text("alert")) && (await text("status-text")) === "Ready");
  await page.click("#toggle");
  await until("captions start again", async () => (await text("status-text")) === "Captions are on", 60_000);
  await meeting.close();
  await until("the meeting tab closing", async () => /no longer shared/.test(await text("alert")) && (await text("status-text")) === "Ready");
  assert.equal(await page.evaluate(() => window.testMic.getTracks()[0].readyState), "ended");
  step("a refused microphone is explained, and an allowed one is released at the end");
  step("closing the meeting tab ends captions with an explanation");
  await page.click("#delete").catch(() => {});

  await page.goto(`${site}/privacy.html`);
  assert.match(await page.$eval("article", (n) => n.textContent), /stay on your computer/);
  if (shots) await page.screenshot({ path: `${shots}/web-3-privacy.png`, fullPage: true });
  assert.deepEqual(problems, []);
  console.log(`[web, ${provider}] all passed`);
} catch (error) {
  console.error(`[web, ${provider}] FAILED`, error.message, problems);
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  await browser.close();
  http.closeAllConnections();
  http.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
