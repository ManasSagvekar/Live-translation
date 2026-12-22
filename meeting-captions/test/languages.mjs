// Demo of Detect automatically: a meeting where people speak Spanish, then French,
// then English, then German, captioned by the website and translated into English.
// The Spanish, French and German voices are real people (demo/clips); the English
// one is a Windows voice. German is not downloaded beforehand, so the demo also
// presses the Download button the page offers when it first hears German.
//   npm run demo:languages [-- --keep]
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import { speak } from "../demo/voices.mjs";
import "../scripts/build-web.mjs";

const keep = process.argv.includes("--keep");
const TAB = "Language demo meeting";
const GAP = 1.8; // seconds between speakers
const clips = JSON.parse(readFileSync("demo/clips/clips.json", "utf8"));
const ENGLISH = [
  "Thank you both. Let's switch to English for the summary.",
  "We agreed to launch the new website next Friday.",
];
const say = (text) => console.log(`[languages] ${text}`);
const until = async (label, check, ms) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    try {
      if ((last = await check())) return last;
    } catch (error) {
      last = error.message;
    }
  }
  throw new Error(`Timed out: ${label}. Last value: ${JSON.stringify(last)}`);
};

const temp = mkdtempSync(path.join(tmpdir(), "captions-languages-"));
const english = speak(ENGLISH.map((text) => ({ person: 0, text })), temp);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".wav": "audio/wav" };
const headers = Object.fromEntries(JSON.parse(readFileSync("vercel.json", "utf8")).headers[0].headers.map(({ key, value }) => [key, value]));
const http = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  const send = (file, extra = {}) => {
    const body = readFileSync(file);
    response.writeHead(200, { ...extra, "Content-Type": TYPES[path.extname(file)] ?? "text/plain" }).end(body);
  };
  try {
    if (pathname === "/meeting") return response.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><title>${TAB}</title><h1>Meeting</h1>`);
    if (pathname.startsWith("/clips/")) return send(path.join("demo/clips", path.basename(pathname)));
    const spoken = /^\/english-(\d)\.wav$/.exec(pathname);
    if (spoken) return send(english[spoken[1]]);
    return send(path.join("dist/web", path.normalize(pathname === "/" ? "/index.html" : pathname)), headers);
  } catch {
    response.writeHead(404).end();
  }
});
http.listen(4175, "127.0.0.1"); // always the same address, so the profile keeps what it downloaded
await once(http, "listening");
const site = "http://localhost:4175";

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: false,
  pipe: true,
  defaultViewport: null,
  protocolTimeout: 300_000,
  userDataDir: path.resolve("demo/.profile-languages"),
  ignoreDefaultArgs: ["--mute-audio"],
  args: ["--window-size=1280,900", "--autoplay-policy=no-user-gesture-required", `--auto-select-tab-capture-source-by-title=${TAB}`, "--force_high_performance_gpu"],
});
const problems = [];
let failed = false;
let page;
/** Prints what the page shows, and returns the captions. */
async function report() {
  const lines = await page.$$eval("#lines li", (items) =>
    items.map((li) => ({
      language: li.querySelector(".meta span:nth-of-type(2)")?.textContent ?? "",
      text: li.querySelector(".text")?.textContent ?? li.textContent,
      translation: li.querySelector(".translation")?.textContent ?? "",
      gap: li.classList.contains("gap"),
    })));
  console.log("\n--- Transcript ---");
  for (const l of lines) console.log(`  [${l.gap ? "gap" : l.language}] ${l.text}${l.translation ? `\n      → ${l.translation}` : ""}`);
  console.log(`--- Language panel: ${await page.$eval("#heard", (n) => n.textContent || "(empty)")}`);
  console.log(`--- Status: ${await page.$eval("#status-text", (n) => n.textContent)}; alert: ${await page.$eval("#alert", (n) => n.textContent || "(none)")}\n`);
  return lines.filter((l) => !l.gap);
}
try {
  const meeting = await browser.newPage();
  await meeting.goto(`${site}/meeting`);
  page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
    else if (process.env.DEBUG && message.text().startsWith("[detect]")) console.log(`    ${message.text()}`);
  });
  await page.goto(site);
  await until("the page loads", () => page.$eval("html", (n) => n.dataset.ready), 15_000);
  await page.evaluate(async () => {
    const { local } = await import("./lib/storage.js");
    const { settings } = await local.get("settings");
    await local.remove("sessions");
    localStorage.setItem("captions-debug", "on");
    await local.set({ settings: { ...settings, acceptedNotice: true, provider: "chrome", speechLanguage: "auto", targetLanguage: "en", includeMic: false } });
  });
  await page.reload();
  await until("the page loads", () => page.$eval("html", (n) => n.dataset.ready), 15_000);

  // Spanish, French and English are downloaded beforehand, as after a first use. German is left for the demo.
  const cdp = await page.createCDPSession();
  const withClick = async (expression) =>
    (await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true })).result.value;
  for (const language of ["en-US", "es-ES", "fr-FR"]) {
    say(`${language} speech: ${await withClick(`SpeechRecognition.install({ langs: ["${language}"], processLocally: true }).then(String, (e) => e.message)`)}`);
  }
  for (const source of ["es", "fr"]) {
    say(`${source} to en translation: ${await withClick(`Translator.create({ sourceLanguage: "${source}", targetLanguage: "en" }).then(() => "ready", (e) => e.message)`)}`);
  }
  const germanBefore = await page.evaluate(async () => [
    await SpeechRecognition.available({ langs: ["de-DE"], processLocally: true }),
    await Translator.availability({ sourceLanguage: "de", targetLanguage: "en" }),
  ]);
  say(`German before the demo: speech ${germanBefore[0]}, translation ${germanBefore[1]}`);

  const text = (id) => page.$eval(`#${id}`, (n) => n.textContent);
  await page.click("#toggle");
  let shown = "";
  await until("captions start", async () => {
    const [status, alert] = [await text("status-text"), await text("alert")];
    if (alert) throw new Error(alert);
    if (status !== shown) say((shown = status));
    return status === "Captions are on";
  }, 300_000);

  const play = (files) =>
    meeting.evaluate(async (files, gap) => {
      const context = new AudioContext();
      const volume = new GainNode(context, { gain: 0.15 });
      volume.connect(context.destination);
      let at = context.currentTime + 0.5;
      for (const file of files) {
        const buffer = await context.decodeAudioData(await (await fetch(file)).arrayBuffer());
        const source = new AudioBufferSourceNode(context, { buffer });
        source.connect(volume);
        source.start(at);
        at += buffer.duration + gap;
      }
      await new Promise((resolve) => setTimeout(resolve, (at - context.currentTime) * 1000));
      await context.close();
    }, files, GAP);

  const spoken = clips.filter((c) => c.language !== "de");
  say("The meeting speaks Spanish, then French, then English…");
  await play([...spoken.map((c) => `/clips/${c.file}`), "/english-0.wav", "/english-1.wav"]);
  await sleep(6000);

  say("Now German, which is not downloaded yet…");
  const [german1, german2] = clips.filter((c) => c.language === "de");
  await play([`/clips/${german1.file}`]);
  // The page offers what German still needs: its speech, its translation, or both.
  await until("the page offers to download German", () => page.$eval("#heard", (n) => /German heard/.test(n.textContent) && !n.hidden), 20_000);
  say(`The page says: "${await page.$eval("#heard", (n) => n.textContent)}" Pressing Download German…`);
  await page.click("#heard button");
  let lastSeen = "";
  await until("German is downloaded", async () => {
    const panel = await page.$eval("#heard", (n) => n.textContent);
    const alert = await text("alert");
    if (`${panel}${alert}` !== lastSeen) say((lastSeen = `${panel}${alert ? ` (${alert})` : ""}`));
    if (/again/.test(alert)) await page.click("#heard button").catch(() => {});
    return !(await page.$("#heard button"));
  }, 240_000);
  say("German downloaded. The next German sentence…");
  await play([`/clips/${german2.file}`]);
  await sleep(8000);

  const lines = await report();

  const words = (s) => s.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [];
  const NAMES = { es: "Spanish", fr: "French", de: "German", en: "English" };
  const results = Object.entries(NAMES).map(([code, name]) => {
    const wanted = code === "en" ? ENGLISH : clips.filter((c) => c.language === code).map((c) => c.text);
    const mine = lines.filter((l) => l.language === name);
    const heard = new Set(words(mine.map((l) => l.text).join(" ")));
    const all = words(wanted.join(" "));
    const share = all.filter((w) => heard.has(w)).length / all.length;
    // German is translated from when its translation is downloaded, so its last caption must be.
    const translated = code === "en" || (mine.length > 0 && (code === "de" ? Boolean(mine.at(-1).translation) : mine.every((l) => l.translation)));
    say(`${name}: ${mine.length} captions, ${Math.round(share * 100)}% of the words, ${translated ? "translated" : "NOT all translated"}`);
    return share >= 0.6 && translated;
  });
  const wrongLanguage = lines.filter((l) => !Object.values(NAMES).includes(l.language));
  if (wrongLanguage.length) say(`Captions labelled with another language: ${wrongLanguage.length}`);
  await page.screenshot({ path: (mkdirSync("demo-results", { recursive: true }), "demo-results/languages.png") });
  if (problems.length) say(`Page errors: ${problems.join(" | ")}`);
  failed = !results.every(Boolean) || problems.length > 0;
  say(failed ? "DEMO FAILED" : "DEMO PASSED. Picture: demo-results/languages.png");
  if (keep) {
    say("Close the browser window to finish.");
    await new Promise((resolve) => browser.once("disconnected", resolve));
  }
} catch (error) {
  failed = true;
  if (page) await report().catch(() => {});
  say(`DEMO FAILED: ${error.message} ${problems.join(" | ")}`);
} finally {
  process.exitCode = failed ? 1 : 0;
  await browser.close().catch(() => {});
  http.closeAllConnections();
  http.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
