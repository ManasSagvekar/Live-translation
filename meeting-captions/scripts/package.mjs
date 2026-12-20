// Makes the zip to upload to a browser store: dist/meeting-captions-<version>.zip
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const { version, name } = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
const file = path.resolve("dist", `meeting-captions-${version}.zip`);
mkdirSync("dist", { recursive: true });
rmSync(file, { force: true });
// tar is part of Windows 10 and later, and of macOS. On Linux, use zip instead.
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "bsdtar";
execFileSync(tar, ["-a", "-c", "-f", file, "-C", "extension", ...readdirSync("extension")]);
console.log(`${name} ${version}: ${file} (${(statSync(file).size / 1e6).toFixed(1)} MB)`);
