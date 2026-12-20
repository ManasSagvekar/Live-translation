// Makes the store pictures from the real extension, during the local demo call.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";

const temp = mkdtempSync(path.join(tmpdir(), "store-"));
const demo = spawnSync(process.execPath, ["demo/demo.mjs", "--check"], { stdio: "inherit", env: { ...process.env, STORE_SHOTS: temp } });
if (demo.status !== 0) process.exit(1);
const data = (file) => `data:image/png;base64,${readFileSync(file).toString("base64")}`;
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, pipe: true, enableExtensions: [path.resolve("extension")],
});
try {
  const page = await browser.newPage();
  const draw = async (name, width, height, html) => {
    await page.setViewport({ width, height });
    await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;width:${width}px;height:${height}px;background:#0c2a20;color:#f3f8f1;font-family:"Segoe UI",sans-serif;overflow:hidden}</style>${html}`);
    await page.screenshot({ path: `store/${name}.png` });
  };
  await draw("screenshot-1-captions", 1280, 800, `<div style="display:flex"><img src="${data(`${temp}/meeting.png`)}" width=900 height=800><img src="${data(`${temp}/panel.png`)}" width=380 height=800></div>`);
  await draw("promo-small", 440, 280, `<div style="display:grid;place-content:center;justify-items:center;height:100%;gap:14px;text-align:center"><img src="${data("extension/icons/128.png")}" width=84><b style="font-size:27px">Meeting Captions</b><span style="font-size:17px;color:#b4cfc1">Live captions and translation,<br>on your own computer</span></div>`);
  let extension;
  while (!(extension = [...(await browser.extensions()).values()][0])) await new Promise((r) => setTimeout(r, 100));
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${extension.id}/options/options.html`);
  await page.screenshot({ path: "store/screenshot-2-settings.png" });
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}
