// Manifest V3 forbids loading code from a CDN, so the official Anthropic SDK is
// bundled into the extension. Run again after upgrading @anthropic-ai/sdk.
import { build } from "esbuild";
await build({
  stdin: { contents: 'export { default } from "@anthropic-ai/sdk";', resolveDir: process.cwd() },
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "chrome116",
  minify: true,
  legalComments: "eof",
  outfile: "extension/vendor/anthropic.js",
});
