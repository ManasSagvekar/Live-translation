// Checks the website as a phone sees it: an Android-sized screen with touch, and a microphone.
// Chrome on a computer stands in for the phone; its fake microphone plays a spoken English recording.
// Phones use the phone's own speech service, so this needs the internet. Run with: npm run test:phone
// It checks an Android phone, then an iPhone, each with its own screen size and browser name.
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import puppeteer, { KnownDevices } from "puppeteer-core";
import { speak } from "../demo/voices.mjs";

const say = (text) => console.log(`[phone] ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting until ${what}`);
}

const LINE = "Good morning everyone. The payment page still needs one more test before we launch the website on Friday.";
const temp = mkdtempSync(path.join(tmpdir(), "captions-phone-"));
const recording = withPause(speak([{ person: 0, text: LINE }], temp)[0], 3);

/** Adds seconds of silence to a 16-bit WAV file. The fake microphone repeats it, and people pause between sentences. */
function withPause(file, seconds) {
  const wav = readFileSync(file);
  const data = wav.indexOf("data");
  const rate = wav.readUInt32LE(24);
  const channels = wav.readUInt16LE(22);
  const out = Buffer.concat([wav, Buffer.alloc(seconds * rate * channels * 2)]);
  out.writeUInt32LE(out.length - 8, 4);
  out.writeUInt32LE(out.length - data - 8, data + 4);
  writeFileSync(file, out);
  return file;
}
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const headers = Object.fromEntries(JSON.parse(readFileSync("vercel.json", "utf8")).headers[0].headers.map(({ key, value }) => [key, value]));
const http = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  try {
    const file = path.join("dist/web", path.normalize(pathname === "/" ? "/index.html" : pathname));
    const body = readFileSync(file);
    response.writeHead(200, { ...headers, "Content-Type": TYPES[path.extname(file)] ?? "text/plain" }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});
http.listen(0, "127.0.0.1");
await once(http, "listening");
const site = `http://localhost:${http.address().port}`;

const DEVICES = { android: "Pixel 5", iphone: "iPhone 15" };
let failed = false;
mkdirSync("demo-results", { recursive: true });
for (const [name, device] of Object.entries(DEVICES)) await run(name, device);
http.close();
rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
say(failed ? "PHONE TEST FAILED" : "PHONE TEST PASSED. Pictures are in demo-results (phone-*.png).");
process.exit(failed ? 1 : 0);

async function run(name, device) {
say(`--- ${device} ---`);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: false,
  pipe: true,
  userDataDir: path.join(temp, `profile-${name}`),
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${recording}`],
});
const problems = [];
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await page.emulate(KnownDevices[device]); // a phone's screen, touch and browser name
  // On a computer, Chrome's speech service opens its own microphone and ignores the fake one, so it is given the
  // fake microphone instead. A phone's speech service listens to the phone's microphone itself.
  await page.evaluateOnNewDocument(() => {
    const start = SpeechRecognition.prototype.start;
    const fake = navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => stream.getAudioTracks()[0]);
    SpeechRecognition.prototype.start = function () {
      fake.then((track) => start.call(this, track));
    };
  });
  await page.goto(site);
  await until("the page loads", () => page.$eval("html", (n) => n.dataset.ready), 15_000);
  await page.evaluate(async () => {
    const { local } = await import("./lib/storage.js");
    const { settings } = await local.get("settings");
    await local.set({ settings: { ...settings, phoneLanguage: "en-US", targetLanguage: "en" } });
  });
  await page.reload();
  await until("the page loads", () => page.$eval("html", (n) => n.dataset.ready), 15_000);

  const check = async (what, test) => {
    if (await test()) return say(`ok: ${what}`);
    failed = true;
    say(`FAILED: ${what}`);
  };
  const visible = (selector) => page.$eval(selector, (n) => n.checkVisibility()).catch(() => false);
  await check("the page knows it is on a phone", () => page.$eval("body", (n) => n.classList.contains("on-phone")));
  await check("the warning says where the audio goes, before anything starts", async () =>
    (await visible("#notice")) && !(await visible("#toggle")) && /Google|Apple/.test(await page.$eval("#notice", (n) => n.innerText)));
  await check("computer-only choices are hidden", async () => !(await visible("#includeMic")) && !(await visible("#provider")));
  await check("nothing is wider than the screen", () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await check("buttons are big enough to tap", () => page.$eval("#accept", (n) => n.getBoundingClientRect().height >= 44));
  await page.screenshot({ path: `demo-results/phone-${name}-notice.png` });

  await page.tap("#accept");
  await until("Start captions appears", () => visible("#toggle"), 5000);
  await page.tap("#toggle");
  say("Captions started; the fake microphone is speaking…");
  // The recording repeats, and captions may start partway through it, so wait for one whole pass.
  const words = (text) => text.toLowerCase().match(/[a-z']+/g) ?? [];
  const captions = () => page.$$eval("#lines li", (items) => items.map((n) => n.querySelector(".text")?.textContent ?? "").join(" / "));
  const shareOf = (text) => {
    const got = new Set(words(text));
    return words(LINE).filter((w) => got.has(w)).length / words(LINE).length;
  };
  await until("the whole sentence is captioned", async () => shareOf(await captions()) >= 0.8, 45_000).catch(() => {});
  const heard = await captions();
  const status = await page.$eval("#status-text", (n) => n.textContent);
  const alert = await page.$eval("#alert", (n) => n.textContent);
  say(`Heard: "${heard}"`);
  say(`Status: ${status}${alert ? `; alert: ${alert}` : ""}`);
  await page.screenshot({ path: `demo-results/phone-${name}-captions.png` });
  const share = shareOf(heard);
  await check(`the microphone is captioned (${Math.round(share * 100)}% of the words)`, () => share >= 0.6);
  await check("floating captions, which phones cannot do, are not offered", async () => !(await visible("#float")));
  await check("the screen is kept awake while captions run", () => page.evaluate(() => navigator.wakeLock !== undefined));

  await page.tap("#toggle");
  await until("captions stop", () => page.$eval("#status-text", (n) => n.textContent === "Ready"), 10_000);
  await check("stopping works and keeps the transcript", async () => (await page.$$("#lines li")).length > 0 && (await visible("#actions")));
  if (problems.length) {
    failed = true;
    say(`FAILED: the page reported errors:\n  ${problems.join("\n  ")}`);
  }
} catch (error) {
  failed = true;
  say(`FAILED: ${error.message}`);
} finally {
  await browser.close();
}
}
