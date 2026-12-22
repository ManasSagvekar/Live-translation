// The conversation used by the demo and the website test, spoken by the voices built into Windows.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const SCRIPT = [
  { person: 0, text: "Good morning. Are we ready to launch the website on Friday?" },
  { person: 1, text: "Almost. The payment page still needs one more test." },
  { person: 0, text: "Can you finish that test by Wednesday afternoon?" },
  { person: 1, text: "Yes. I will send the results to everyone on Wednesday." },
];
const RATE = 48_000;
const PAUSE = 1.6; // seconds between lines; long enough to count as the end of a sentence

/** One WAV per person, both the same length, silent while the other one talks. */
/** Speaks each { person, text } into dir/<index>.wav, and returns those files. */
export function speak(lines, dir) {
  if (process.platform !== "win32") throw new Error("The demo uses the voices built into Windows.");
  writeFileSync(path.join(dir, "script.json"), JSON.stringify(lines));
  const run = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "speech.ps1"), "-Script", path.join(dir, "script.json"), "-OutDir", dir],
    { encoding: "utf8", timeout: 60_000 },
  );
  if (run.status !== 0) throw new Error(`Could not create the voices. ${run.stderr || run.error?.message || ""}`);
  return lines.map((_, i) => path.join(dir, `${i}.wav`));
}

export function makeVoices(dir) {
  speak(SCRIPT, dir);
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

const words = (text) => new Set(text.toLowerCase().match(/[a-z]+/g));
/** Sentences may be split or joined, so this judges by the words: at least 80% must be there. */
export function captionsMatch(captions, lines) {
  const heard = words(captions.join(" "));
  const wanted = [...words(lines.map((l) => l.text).join(" "))];
  return wanted.filter((w) => heard.has(w)).length >= wanted.length * 0.8;
}
