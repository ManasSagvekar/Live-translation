// Manifest V3 forbids loading code from a CDN, so the libraries are bundled into
// the extension. Run again after upgrading one of them.
import { copyFileSync } from "node:fs";
import { build } from "esbuild";

const bundle = (contents, outfile) =>
  build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome116",
    minify: true,
    legalComments: "eof",
    outfile,
  });

await bundle('export { default } from "@anthropic-ai/sdk";', "extension/vendor/anthropic.js");
await bundle(
  'export { env, AutoProcessor, AutoTokenizer, Tensor, WhisperForConditionalGeneration } from "@huggingface/transformers";',
  "extension/vendor/transformers.js",
);
// Runs Whisper on the graphics card. Must be the version that transformers.js was built with.
for (const type of ["mjs", "wasm"]) {
  const name = `ort-wasm-simd-threaded.asyncify.${type}`;
  copyFileSync(`node_modules/onnxruntime-web/dist/${name}`, `extension/vendor/${name}`);
}
