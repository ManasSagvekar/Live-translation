// Checks that the shipped extension, unmodified, can reach the real services and
// nothing else. Sends a made-up key, so each service should refuse it.
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true, pipe: true, enableExtensions: [path.resolve("extension")],
});
try {
  while (!(await browser.extensions()).size) await sleep(100);
  const { id } = [...(await browser.extensions()).values()][0];
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${id}/options/options.html`);
  const result = await page.evaluate(async () => {
    const blocked = [];
    document.addEventListener("securitypolicyviolation", (e) => blocked.push(e.blockedURI));
    const { GladiaProvider } = await import("../providers/gladia.js");
    const { loadSettings } = await import("../lib/settings.js");
    const { generateNotes, describeClaudeError } = await import("../lib/claude.js");
    const settings = { ...(await loadSettings()), provider: "gladia", gladiaKey: "made-up", anthropicKey: "made-up" };
    const said = (promise, explain = (e) => e.message) => promise.then(() => "accepted?!", explain);
    const out = {
      gladia: await said(new GladiaProvider({ settings, channels: 1, sampleRate: 16000, targetLanguage: "" }, {}).connect()),
      claude: await said(generateNotes({ settings, session: { title: "t", startedAt: 0 }, transcript: "x" }), describeClaudeError),
    };
    // Deepgram hides its refusal from browsers, so only check that the attempt itself is allowed.
    await new Promise((done) => { new WebSocket("wss://api.deepgram.com/v1/listen", ["token", "made-up"]).onerror = done; setTimeout(done, 5000); });
    const reported = () => new Promise((done) => setTimeout(done, 500)); // violations are reported a moment later
    await reported();
    const allowed = [...blocked];
    out.elsewhere = await said(fetch("https://example.com/"));
    await reported();
    return { ...out, blockedRealServices: allowed, blockedInTotal: blocked };
  });
  console.log(result);
  const ok = /rejected the API key/.test(result.gladia) && /rejected the API key/.test(result.claude) && !result.blockedRealServices.length && result.blockedInTotal.length === 1;
  console.log(ok ? "shipped version ok" : "PROBLEM");
  process.exitCode = ok ? 0 : 1;
} finally {
  await browser.close();
}
