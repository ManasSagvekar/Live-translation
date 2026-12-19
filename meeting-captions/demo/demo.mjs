// A two-person call on this computer, captioned by the real extension.
//   npm run demo               visible, about 45 seconds, then closes by itself
//   npm run demo -- --keep     leaves the windows open until you close them
//   npm run demo -- --quiet    visible and nearly silent
//   npm run demo -- --check    hidden and nearly silent, for a quick pass or fail
// Set GLADIA_KEY to have Gladia transcribe the voices. Without it, a stand-in
// on this computer returns the known script whenever it hears someone speak.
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
import { testCopy } from "../test/prepare.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const results = path.join(root, "demo-results");
const check = process.argv.includes("--check");
const quiet = check || process.argv.includes("--quiet");
const keep = process.argv.includes("--keep") && !check;
const key = process.env.GLADIA_KEY;

const SCRIPT = [
  { person: 0, text: "Good morning. Are we ready to launch the website on Friday?", translation: "Buenos días. ¿Estamos listos para lanzar el sitio web el viernes?" },
  { person: 1, text: "Almost. The payment page still needs one more test.", translation: "Casi. La página de pago todavía necesita una prueba más." },
  { person: 0, text: "Can you finish that test by Wednesday afternoon?", translation: "¿Puedes terminar esa prueba para el miércoles por la tarde?" },
  { person: 1, text: "Yes. I will send the results to everyone on Wednesday.", translation: "Sí. Enviaré los resultados a todos el miércoles." },
];
const RATE = 48_000;
const PAUSE = 1.6; // seconds between lines; must be longer than the stand-in's SILENCE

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

// ---------- Meeting room and stand-in speech service ----------

function serve(voices) {
  const people = [];
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  const http = createServer((request, response) => {
    const voice = /^\/voice\/([01])\.wav$/.exec(request.url);
    if (request.method === "OPTIONS") response.writeHead(204, cors).end();
    else if (request.url.startsWith("/call?")) response.writeHead(200, { "Content-Type": "text/html" }).end(readFileSync(path.join(here, "room.html")));
    else if (voice) response.writeHead(200, { "Content-Type": "audio/wav" }).end(readFileSync(voices[voice[1]].file));
    else if (request.url === "/v2/live") {
      response.writeHead(201, { ...cors, "Content-Type": "application/json" }).end(JSON.stringify({ id: "demo", url: `ws://localhost:${http.address().port}/speech` }));
    } else response.writeHead(404).end();
  });
  new WebSocketServer({ server: http }).on("connection", (socket, request) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/speech") return standIn(socket);
    const person = Number(url.searchParams.get("person"));
    people[person] = socket;
    socket.on("message", (data) => people[1 - person]?.send(String(data)));
    if (people[0] && people[1]) people[0].send(JSON.stringify({ ready: true }));
  });
  return http;
}

/** Does not recognise words. It hears when each channel speaks, and answers with that person's next line. */
function standIn(socket) {
  const SILENCE = 0.9;
  // Channel 0 is the meeting tab (the other person), channel 1 the user's microphone.
  const channels = [1, 0].map((person) => ({ person, lines: SCRIPT.filter((l) => l.person === person), next: 0, began: null, heard: 0, voiced: 0, partial: false }));
  let time = 0;
  const send = (type, data) => socket.send(JSON.stringify({ type, error: null, data }));
  socket.on("message", (data, binary) => {
    if (!binary) {
      if (/stop_recording/.test(String(data))) socket.close(1000);
      return;
    }
    const frames = data.length / 4;
    channels.forEach((channel, c) => {
      let peak = 0;
      for (let i = c * 2; i + 1 < data.length; i += 4) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
      const line = channel.lines[channel.next];
      if (!line) return;
      const utterance = (text) => ({ start: channel.began, end: channel.heard, channel: c, text, language: "en", words: [] });
      const id = `${c}-${channel.next}`;
      if (peak > 60) {
        channel.began ??= time;
        channel.heard = time;
        channel.voiced += frames / 16_000;
        if (!channel.partial && channel.voiced > 0.8) {
          channel.partial = true;
          const words = line.text.split(" ");
          send("transcript", { id, is_final: false, utterance: utterance(words.slice(0, words.length / 2).join(" ")) });
        }
      } else if (channel.began !== null && time - channel.heard > SILENCE) {
        if (channel.voiced > 0.8) { // ignores clicks
          const said = utterance(line.text);
          send("transcript", { id, is_final: true, utterance: said });
          send("translation", { utterance_id: id, utterance: said, original_language: "en", target_language: "es", translated_utterance: { ...said, text: line.translation } });
          channel.next += 1;
        }
        Object.assign(channel, { began: null, voiced: 0, partial: false });
      }
    });
    time += frames / 16_000;
  });
}

// ---------- The demo ----------

const temp = mkdtempSync(path.join(tmpdir(), "meeting-captions-demo-"));
let copy, http, browser;
let closing = false;
async function cleanUp() {
  if (closing) return;
  closing = true;
  await browser?.close().catch(() => {});
  http?.closeAllConnections();
  http?.close();
  copy?.remove();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.once("SIGINT", async () => {
  await cleanUp();
  process.exit(130);
});

try {
  console.log(`Two-person demo. Captions come from ${key ? "Gladia" : "a stand-in with a known script, not real speech recognition (set GLADIA_KEY for that)"}.`);
  const voices = makeVoices(temp);
  const { seconds } = voices[0];
  ok(`voices created (${Math.round(seconds)} seconds of talk)`);

  http = serve(voices);
  http.listen(0);
  await once(http, "listening");
  const origin = `http://localhost:${http.address().port}`;

  copy = testCopy(path.join(root, "extension"));
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: check,
    pipe: true,
    defaultViewport: null,
    handleSIGINT: false,
    enableExtensions: [copy.dir],
    ignoreDefaultArgs: ["--mute-audio"], // it also silences tab capture
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--window-size=1100,760",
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

  // Gladia has to understand the words, so they are never turned down for it.
  const volume = quiet && !key ? 0.05 : 1;
  const people = [(await browser.pages())[0] ?? (await browser.newPage()), await browser.newPage({ type: "window", windowBounds: { left: 700, top: 120, width: 620, height: 480 } })];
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
    (settings) => chrome.storage.local.set({ settings }),
    { provider: "gladia", gladiaKey: key ?? "demo", targetLanguage: "es", spokenLanguages: ["en"], includeMic: true, ...(key ? {} : { endpoints: { gladia: origin } }) },
  );
  await people[0].bringToFront();
  await people[0].triggerExtensionAction(extension);
  const isPanel = (t) => t.url().endsWith("/sidepanel/sidepanel.html");
  const docked = await browser.waitForTarget(isPanel, { timeout: 4000 }).catch(() => null);
  const panel = docked ? await docked.asPage() : await browser.newPage({ background: true });
  if (!docked) await panel.goto(`chrome-extension://${extension.id}/sidepanel/sidepanel.html`);
  const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(url))?.id, `${origin}/call?person=0`);
  await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "start", tabId: id }), tabId);
  await until("Starting captions", async () => {
    const { live } = await worker.evaluate(() => chrome.storage.session.get("live"));
    if (live?.error) throw new Error(live.error);
    return live?.status === "live";
  });
  ok(`captions are on (${docked ? "in the side panel" : "panel opened as a tab"})`);

  await Promise.all(people.map((page) => page.evaluate(() => window.speak())));
  const transcript = () =>
    panel.$$eval("#lines li", (items) => items.map((li) => ({ speaker: li.querySelector("b")?.textContent, text: [...li.children].slice(1).map((n) => n.textContent) })));
  // Gladia may split or join sentences, so judge it by the words instead of the number of lines.
  const words = (text) => new Set(text.toLowerCase().match(/[a-z]+/g));
  const complete = (lines) =>
    [0, 1].every((person) => {
      const mine = lines.filter((l) => (l.speaker === "You") === (person === 0));
      const script = SCRIPT.filter((l) => l.person === person);
      if (!key) return mine.length === script.length && mine.every((l, i) => l.text[0] === script[i].text && l.text[1] === script[i].translation);
      const heard = words(mine.map((l) => l.text[0]).join(" "));
      const wanted = [...words(script.map((l) => l.text).join(" "))];
      return wanted.filter((w) => heard.has(w)).length >= wanted.length * 0.7;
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
