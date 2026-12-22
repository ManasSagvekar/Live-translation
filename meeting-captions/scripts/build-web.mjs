// Makes the website in dist/web from web/ and the code it shares with the extension.
// Needs no packages, so a host such as Vercel can run it without installing anything.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, "dist", "web");
const SHARED = [
  "icons/32.png",
  "lib/export.js", "lib/languages.js", "lib/on-device.js", "lib/safety.js", "lib/settings.js", "lib/storage.js",
  "lib/transcript-store.js", "lib/ui.css", "lib/whisper-engine.js", "lib/whisper-model.js",
  "offscreen/audio.js", "offscreen/pcm-worklet.js", "offscreen/session.js", "offscreen/whisper-worker.js",
  "providers/auto.js", "providers/chrome.js", "providers/provider.js", "providers/segmenter.js", "providers/whisper.js",
  "vendor/transformers.js", "vendor/ort-wasm-simd-threaded.asyncify.mjs", "vendor/ort-wasm-simd-threaded.asyncify.wasm",
  "THIRD-PARTY-NOTICES.txt",
];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of ["index.html", "app.js", "app.css", "phone.js"]) cpSync(path.join(root, "web", file), path.join(out, file));
for (const file of SHARED) cpSync(path.join(root, "extension", file), path.join(out, file));

/** Just enough Markdown for PRIVACY.md: headings, paragraphs, lists, tables, bold and links. */
function html(markdown) {
  const inline = (text) =>
    text
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/\[(.+?)\]\((https:[^)"]+)\)/g, '<a href="$2">$1</a>');
  const cells = (row, tag) => `<tr>${row.slice(1, -1).split("|").map((c) => `<${tag}>${inline(c.trim())}</${tag}>`).join("")}</tr>`;
  return markdown.trim().split(/\r?\n\s*\r?\n/).map((block) => {
    const lines = block.split(/\r?\n/);
    const heading = /^(#+) (.*)/.exec(block);
    if (heading) return `<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`;
    if (lines[0].startsWith("- ")) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>`;
    if (lines[0].startsWith("|")) return `<div class="table"><table>${cells(lines[0], "th")}${lines.slice(2).map((l) => cells(l, "td")).join("")}</table></div>`;
    return `<p>${inline(block)}</p>`;
  }).join("\n");
}
writeFileSync(path.join(out, "privacy.html"), `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Privacy, Meeting Captions</title>
    <link rel="icon" href="icons/32.png" />
    <link rel="stylesheet" href="lib/ui.css" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <div id="bubbles" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <main>
      <article>${html(readFileSync(path.join(root, "PRIVACY.md"), "utf8"))}</article>
      <footer><a href="./">Back to Meeting Captions</a></footer>
    </main>
  </body>
</html>
`);
console.log("Website ready in dist/web");
