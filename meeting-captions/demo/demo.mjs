// A two-person call on this computer, captioned by the real extension.
// The speech recognition is real. By default it is Chrome's own, which is free and
// downloaded on the first run.
//   npm run demo               visible, about a minute, then closes by itself
//   npm run demo -- --keep     leaves the windows open until you close them
//   npm run demo -- --quiet    visible and nearly silent
//   npm run demo -- --check    hidden and nearly silent, for a quick pass or fail
//   npm run demo -- --whisper  uses Whisper (564 MB download on the first run)
// Set GLADIA_KEY to use Gladia instead.
import { createServer } from "node:http";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { WebSocketServer } from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const results = path.join(root, "demo-results");
const check = process.argv.includes("--check");
const quiet = check || process.argv.includes("--quiet");
const keep = process.argv.includes("--keep") && !check;
const key = process.env.GLADIA_KEY;
const provider = key ? "gladia" : process.argv.includes("--whisper") ? "whisper" : "chrome";

const SCRIPT = [
  { person: 0, text: "Good morning. Are we ready to launch the website on Friday?" },
  { person: 1, text: "Almost. The payment page still needs one more test." },
  { person: 0, text: "Can you finish that test by Wednesday afternoon?" },
  { person: 1, text: "Yes. I will send the results to everyone on Wednesday." },
];
const RATE = 48_000;
const PAUSE = 1.6; // seconds between lines; long enough to count as the end of a sentence

const ok = (text) => console.log(`  ok  ${text}`);
async function until(label, test, ms = 15_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      if ((last = await test())) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(150);
  }
  throw new Error(`${label} did not happen within ${ms / 1000} seconds. Last seen: ${typeof last === "string" ? last : JSON.stringify(last)}`);
}

// ---------- Voices ----------

/** One WAV per person, both the same length, silent while the other one talks. */
function makeVoices(dir) {
  if (process.platform !== "win32") throw new Error("The demo uses the voices built into Windows.");
  writeFileSync(path.join(dir, "script.json"), JSON.stringify(SCRIPT));
  const run = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "speech.ps1"), "-Script", path.join(dir, "script.json"), "-OutDir", dir],
    { encoding: "utf8", timeout: 60_000 },
  );
  if (run.status !== 0) throw new Error(`Could not create the voices. ${run.stderr || run.error?.message || ""}`);
  const silence = (seconds) => Buffer.alloc(Math.round(seconds * RATE) * 2);
  const tracks = [[silence(1)], [silence(1)]];
  SCRIPT.forEach(({ person }, i) => {
    const speech = wavData(readFileSync(path.join(dir, `${i}.wav`)));
    tracks[person].push(speech, silence(PAUSE));
    tracks[1 - person].push(Buffer.alloc(speech.length), silence(PAUSE));
  });
  return tracks.map((parts, person) => {
    const file = path.join(dir, `person-${person}.wav`);
    writeFileSync(file, wav(Buffer.concat(parts)));
    return { file, seconds: Buffer.concat(parts).length / 2 / RATE };
  });
}
function wavData(file) {
  for (let at = 12; at + 8 <= file.length; ) {
    const size = file.readUInt32LE(at + 4);
    if (file.toString("latin1", at, at + 4) === "data") return file.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error("Windows produced an unreadable voice file.");
}
function wav(data) {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

// ---------- Meeting room ----------

function serve(voices) {
  // A hidden browser cannot tell which of two windows is in front, so it gets one window.
  const people = [];
  const http = createServer((request, response) => {
    const voice = /^\/voice\/([01])\.wav$/.exec(request.url);
    if (request.url.startsWith("/call?")) response.writeHead(200, { "Content-Type": "text/html" }).end(readFileSync(path.join(here, "room.html")));
    else if (voice) response.writeHead(200, { "Content-Type": "audio/wav" }).end(readFileSync(voices[voice[1]].file));
    else response.writeHead(404).end();
  });
  new WebSocketServer({ server: http }).on("connection", (socket, request) => {
    const url = new URL(request.url, "http://localhost");
    const person = Number(url.searchParams.get("person"));
    people[person] = socket;
    socket.on("message", (data) => people[1 - person]?.send(String(data)));
    if (people[0] && people[1]) people[0].send(JSON.stringify({ ready: true }));
  });
  return http;
}

// ---------- The demo ----------

const temp = mkdtempSync(path.join(tmpdir(), "meeting-captions-demo-"));
let http, browser;
let closing = false;
async function cleanUp() {
  if (closing) return;
  closing = true;
  await browser?.close().catch(() => {});
  http?.closeAllConnections();
  http?.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.once("SIGINT", async () => {
  await cleanUp();
  process.exit(130);
});

try {
  console.log(`Two-person demo. Speech recognition: ${{ chrome: "Chrome, on this computer", whisper: "Whisper, on this computer", gladia: "Gladia" }[provider]}.`);
  const voices = makeVoices(temp);
  const { seconds } = voices[0];
  ok(`voices created (${Math.round(seconds)} seconds of talk)`);

  http = serve(voices);
  http.listen(0, "127.0.0.1"); // this computer only, not the network
  await once(http, "listening");
  const origin = `http://localhost:${http.address().port}`;

  browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: check,
    pipe: true,
    defaultViewport: null,
    handleSIGINT: false,
    enableExtensions: [path.join(root, "extension")],
    userDataDir: path.join(here, ".profile"), // kept, so languages are downloaded only once
    ignoreDefaultArgs: ["--mute-audio"], // it also silences tab capture
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--window-size=1100,760",
      ...(provider === "whisper" ? ["--force_high_performance_gpu"] : []), // the faster of two graphics cards
      // Person 1's voice is the microphone the extension listens to.
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${voices[0].file}%noloop`,
      // The windows overlap, and Chrome slows down covered ones.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });
  const extension = await until("Loading the extension", async () => [...(await browser.extensions()).values()][0]);
  const worker = await (await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(extension.id))).worker();
  await browser.defaultBrowserContext().overridePermissions(`chrome-extension://${extension.id}`, ["microphone"]);

  const volume = quiet ? 0.1 : 1;
  const people = [(await browser.pages())[0] ?? (await browser.newPage()), await browser.newPage(check ? { background: true } : { type: "window", windowBounds: { left: 700, top: 120, width: 620, height: 480 } })];
  const pageErrors = [];
  for (const page of people) {
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => message.type() === "error" && pageErrors.push(message.text()));
  }
  await people[0].goto(`${origin}/call?person=0&volume=${volume}`);
  await people[1].goto(`${origin}/call?person=1&volume=0`); // or the user would hear both sides twice
  for (const [i, page] of people.entries()) {
    await until(`Person ${i + 1} joining`, async () => {
      const state = await page.evaluate(() => window.callState());
      if (state.connection !== "connected" || !state.packets) throw new Error([JSON.stringify(state), ...pageErrors].join(" "));
      return true;
    });
    ok(`Person ${i + 1} is in the call`);
  }

  await worker.evaluate(
    async ({ key, ...settings }) => {
      const { settings: old } = await chrome.storage.local.get("settings");
      await chrome.storage.local.clear(); // transcripts of earlier demos
      await chrome.storage.session.set({ keys: { gladiaKey: key } }); // in memory only, because this profile is kept
      await chrome.storage.local.set({ settings: { ...settings, whisperDownloaded: old?.whisperDownloaded ?? {} } });
    },
    { provider, key: key ?? "", rememberKeys: false, targetLanguage: "es", spokenLanguages: ["en"], includeMic: true },
  );
  if (provider === "whisper") {
    const options = await browser.newPage();
    await options.goto(`chrome-extension://${extension.id}/options/options.html`);
    await options.click("#whisper-download");
    let shown = 0;
    const state = await until("Loading Whisper", async () => {
      const text = await options.$eval("#whisper-state", (n) => n.textContent);
      if (/MB/.test(text) && Date.now() - shown > 15_000) {
        shown = Date.now();
        console.log(`      ${text}`);
      }
      if (/did not load/.test(text)) throw new Error(text);
      return text.startsWith("Ready") && text;
    }, 900_000);
    ok(`Whisper: ${state}`);
    await options.close();
  }

  await people[0].bringToFront();
  await people[0].triggerExtensionAction(extension);
  const panel = await (await browser.waitForTarget((t) => t.url().endsWith("/sidepanel/sidepanel.html"), { timeout: 8000 })).asPage();
  // Chrome allows one language download per click, so a first run needs more than one.
  let started = false;
  for (let click = 1; click <= 4 && !started; click++) {
    await until("The Start button", () => panel.$eval("#toggle", (b) => !b.disabled && b.textContent === "Start captions"));
    await panel.click("#toggle");
    const message = await until("A response to Start", async () => {
      const [status, alert, busy] = await panel.evaluate(() => ["status-text", "alert-text", "toggle"].map((id) => document.getElementById(id)).map((n) => (n.id === "toggle" ? n.disabled : n.textContent)));
      return /Captions are on|Connecting/.test(status) ? "started" : !busy && alert;
    }, 120_000);
    if (message === "started") started = true;
    else if (/Press Start captions again/.test(message)) ok("a language was downloaded (first run only)");
    else throw new Error(message);
  }
  // They talk straight away. Audio is held while the recognition gets ready, so nothing may be lost.
  await Promise.all(people.map((page) => page.evaluate(() => window.speak())));
  await until("Starting captions", async () => {
    const { live } = await worker.evaluate(() => chrome.storage.session.get("live"));
    if (live?.error) throw new Error(live.error);
    return live?.status === "live" || Promise.reject(new Error(`${live?.status} ${live?.message ?? ""}`));
  }, 40_000);
  ok("captions are on, started from the side panel");

  const transcript = () =>
    panel.$$eval("#lines li", (items) => items.map((li) => ({ speaker: li.querySelector("b")?.textContent, text: [...li.children].slice(1).map((n) => n.textContent) })));
  // Sentences may be split or joined, so judge by the words instead of the number of lines.
  const words = (text) => new Set(text.toLowerCase().match(/[a-z]+/g));
  const complete = (lines) =>
    [0, 1].every((person) => {
      const mine = lines.filter((l) => (l.speaker === "You") === (person === 0));
      const script = SCRIPT.filter((l) => l.person === person);
      const heard = words(mine.map((l) => l.text[0]).join(" "));
      const wanted = [...words(script.map((l) => l.text).join(" "))];
      return wanted.filter((w) => heard.has(w)).length >= wanted.length * 0.8 && mine.every((l) => l.text[1]);
    });
  await until("Captioning both people", async () => {
    const lines = await transcript();
    return complete(lines) || Promise.reject(new Error(JSON.stringify(lines)));
  }, (seconds + 15) * 1000);
  ok("both people were captioned and translated");
  for (const [i, page] of people.entries()) {
    const { heardOther } = await page.evaluate(() => window.callState());
    if (!heardOther) throw new Error(`Person ${i + 1} heard only silence.`);
  }
  ok("each person heard the other");

  console.log("");
  for (const { speaker, text } of await transcript()) console.log(`  ${speaker}: ${text.join("\n      ")}`);
  console.log("");
  mkdirSync(results, { recursive: true });
  for (const [i, page] of people.entries()) {
    await page.bringToFront();
    await page.screenshot({ path: path.join(results, `person-${i + 1}.png`) });
  }
  await people[0].bringToFront();

  if (keep) {
    console.log("DEMO PASSED. Close the browser windows or press Ctrl+C to finish.");
    if (browser.connected) await once(browser, "disconnected");
  } else {
    if (!check) await sleep(5000); // time to read the last caption
  }
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: "stop" })).catch(() => {});
  if (!keep) console.log("DEMO PASSED. Pictures are in demo-results.");
} catch (error) {
  console.error(`DEMO FAILED. ${error.message}`);
  process.exitCode = 1;
} finally {
  await cleanUp();
}
