// The shipped extension may only connect to the real services. Tests use a
// temporary copy that may also connect to localhost (but not 127.0.0.1).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export function testCopy(source = "extension") {
  const dir = mkdtempSync(path.join(tmpdir(), "meeting-captions-"));
  cpSync(source, dir, { recursive: true });
  const file = path.join(dir, "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const csp = manifest.content_security_policy?.extension_pages;
  if (csp) {
    manifest.content_security_policy.extension_pages = csp.replace("connect-src", "connect-src http://localhost:* ws://localhost:*");
    writeFileSync(file, JSON.stringify(manifest));
  }
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}
