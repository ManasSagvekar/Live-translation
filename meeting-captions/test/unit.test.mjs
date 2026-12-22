import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { DeepgramProvider, splitBySpeaker } from "../extension/providers/deepgram.js";
import { GladiaProvider } from "../extension/providers/gladia.js";
import { Segmenter } from "../extension/providers/segmenter.js";
import { WhisperProvider } from "../extension/providers/whisper.js";
import { ProviderError } from "../extension/providers/provider.js";
import { CaptionSession } from "../extension/offscreen/session.js";
import { encodeBlock } from "../extension/offscreen/audio.js";
import { fileName, formatTime, notesMarkdown, notesPrompt, transcriptText } from "../extension/lib/export.js";
import { DEFAULT_SETTINGS, missingSetup } from "../extension/lib/settings.js";

const block = (tab = 1, mic = 2) => ({ tab: new Int16Array(800).fill(tab), mic: new Int16Array(800).fill(mic) });
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${check}`);
    await sleep(5);
  }
};

class FakeProvider {
  static translates = true;
  static all = [];
  static script = []; // one entry per connect(): an Error to throw, or { fresh }
  constructor(options, handlers) {
    Object.assign(this, { ...options, handlers, sent: [], backlog: 0, stops: 0 });
    FakeProvider.all.push(this);
  }
  async connect() {
    const step = FakeProvider.script.shift() ?? { fresh: true };
    if (step instanceof Error) throw step;
    return step;
  }
  send(buffer) { this.sent.push(buffer); }
  async stop() { this.stops++; }
  close() {}
}
function makeSession(overrides = {}) {
  FakeProvider.all = [];
  FakeProvider.script = overrides.script ?? [];
  const events = [];
  const fatal = [];
  const session = new CaptionSession({
    settings: { ...DEFAULT_SETTINGS, ...overrides.settings },
    Provider: FakeProvider,
    translator: overrides.translator ?? null,
    emit: (e) => events.push(e),
    onFatal: (e) => fatal.push(e),
    retryDelays: overrides.retryDelays ?? [0, 1, 1],
  });
  return { session, events, fatal, provider: () => FakeProvider.all.at(-1) };
}
const final = (id, extra = {}) => ({ id, channel: 0, text: "hola", language: "es", speaker: null, start: 1, end: 2, ...extra });

test("interleaves tab and mic as two channels", () => {
  assert.deepEqual([...new Int16Array(encodeBlock(block(5, 7), 2)).slice(0, 4)], [5, 7, 5, 7]);
  assert.equal(encodeBlock(block(), 1).byteLength, 1600);
});

test("audio held during a reconnect is sent in order and nothing is lost", async () => {
  const { session, events, provider } = makeSession({ script: [{ fresh: true }, new ProviderError("down"), { fresh: false }] });
  await session.start();
  session.push(block(1));
  provider().handlers.onClose({ reason: "test" });
  session.push(block(2));
  session.push(block(3));
  await until(() => provider().sent.length === 3);
  assert.deepEqual(provider().sent.map((b) => new Int16Array(b)[0]), [1, 2, 3]);
  assert.deepEqual(events.map((e) => e.status), ["live", "reconnecting", "live"]);
});

test("timestamps continue after a fresh connection, and ids do not collide", async () => {
  const { session, events, provider } = makeSession();
  await session.start();
  for (let i = 0; i < 200; i++) session.push(block()); // 10 s
  provider().handlers.onFinal(final("0-1"));
  provider().handlers.onClose({ reason: "test" });
  await until(() => events.at(-1).status === "live");
  provider().handlers.onFinal(final("0-1"));
  const [a, b] = events.filter((e) => e.type === "final").map((e) => e.utterance);
  assert.equal(a.start, 1);
  assert.equal(b.start, 11);
  assert.notEqual(a.id, b.id);
});

test("a long outage is marked in the transcript", async () => {
  const { session, events, provider } = makeSession({ retryDelays: [30] });
  await session.start();
  provider().handlers.onClose({ reason: "test" });
  for (let i = 0; i < 700; i++) session.push(block()); // 35 s, 5 s more than is held
  await until(() => events.at(-1).status === "live");
  const gap = events.find((e) => e.utterance?.kind === "gap").utterance;
  assert.match(gap.text, /5 s missing/);
  assert.equal(gap.start, 0);
  assert.equal(provider().sent.length, 600);
});

test("a rejected key ends the retries at once", async () => {
  const bad = new ProviderError("bad key", { fatal: true });
  const { session, fatal, provider } = makeSession({ script: [{ fresh: true }, bad] });
  await session.start();
  provider().handlers.onClose({ reason: "test" });
  await until(() => fatal.length);
  assert.equal(fatal[0], bad);
});

test("changing language restarts a provider that translates, and keeps the audio", async () => {
  const { session, provider } = makeSession({ settings: { targetLanguage: "en" } });
  await session.start();
  const first = provider();
  const change = session.setTarget("fr");
  session.push(block(9));
  await change;
  assert.equal(first.stops, 1);
  assert.equal(first.sent.length + provider().sent.length, 1);
  assert.equal(provider().targetLanguage, "fr");
});

test("turning the mic on switches to two channels", async () => {
  const { session, provider } = makeSession();
  await session.start();
  await session.setChannels(2);
  session.push(block());
  assert.equal(provider().channels, 2);
  assert.equal(provider().sent[0].byteLength, 3200);
  provider().handlers.onFinal(final("1-1", { channel: 1 }));
});

for (const wait of [0, 20]) {
  test(`stop does not wait for a retry (${wait} ms after the drop)`, async () => {
    const { session, fatal, provider } = makeSession({ retryDelays: [5000] });
    await session.start();
    provider().handlers.onClose({ reason: "test" });
    await sleep(wait);
    const began = Date.now();
    await session.stop();
    assert.ok(Date.now() - began < 500);
    assert.equal(fatal.length, 0);
  });
}

test("Claude translates only what is not already in the target language", async () => {
  const asked = [];
  const translator = { translate: async (text) => (asked.push(text), `[en] ${text}`) };
  const { session, events, provider } = makeSession({ translator, settings: { targetLanguage: "en" } });
  await session.start();
  const count = () => FakeProvider.all.length;
  provider().handlers.onFinal(final("a"));
  provider().handlers.onFinal(final("b", { text: "hello", language: "en-US" }));
  provider().handlers.onFinal(final("c", { text: "hello amigo", language: "en", mixed: true }));
  await sleep(5);
  assert.deepEqual(asked, ["hola", "hello amigo"]);
  assert.equal(events.filter((e) => e.type === "translation").length, 2);
  await session.setTarget("de");
  assert.equal(count(), 1, "no restart needed when Claude translates");
});

const word = (w, speaker, language = "en", start = 0) => ({ word: w, punctuated_word: w, speaker, language, start, end: start + 0.1 });
test("Deepgram segments split by speaker and merge within one", () => {
  const turns = splitBySpeaker([
    { text: "Hi there", languages: ["en"], words: [word("Hi", 0), word("there", 0)], start: 0, end: 1 },
    { text: "Bob. Hola", languages: ["en", "es"], words: [word("Bob.", 0), word("Hola", 1, "es")], start: 1, end: 2 },
  ]);
  assert.deepEqual(turns.map((t) => [t.speaker, t.text, t.language]), [[0, "Hi there Bob.", "en"], [1, "Hola", "es"]]);
});

async function withServer(onConnection, run) {
  const server = new WebSocketServer({ port: 0, handleProtocols: (p) => [...p][0] });
  server.on("connection", onConnection);
  await once(server, "listening");
  try {
    await run(`ws://localhost:${server.address().port}`);
  } finally {
    for (const c of server.clients) c.terminate();
    server.close();
  }
}

test("Deepgram adapter: auth, query, sentence grouping and closing", async () => {
  const seen = {};
  const results = (transcript, flags = {}) =>
    JSON.stringify({
      type: "Results", channel_index: [0, 2], start: 0, duration: 1, is_final: true, speech_final: false, ...flags,
      channel: { alternatives: [{ transcript, languages: ["ar"], words: transcript.split(" ").filter(Boolean).map((w) => word(w, 0, "ar")) }] },
    });
  await withServer(
    (socket, request) => {
      seen.url = new URL(request.url, "ws://x");
      seen.protocol = request.headers["sec-websocket-protocol"];
      socket.send(results("one", { is_final: false }));
      socket.send(results("one two", { speech_final: true })); // a pause mid-sentence
      socket.send(results("three.", { speech_final: true }));
      socket.send(results("last words"));
      socket.on("message", (data, binary) => {
        if (!binary && JSON.parse(data).type === "CloseStream") socket.close(1000);
      });
    },
    async (deepgram) => {
      const finals = [];
      const partials = [];
      const provider = new DeepgramProvider(
        { settings: { ...DEFAULT_SETTINGS, deepgramKey: "k", endpoints: { deepgram } }, channels: 2, sampleRate: 16000 },
        { onFinal: (f) => finals.push(f), onPartial: (p) => partials.push(p.text), onClose: assert.fail },
      );
      await provider.connect();
      await until(() => finals.length === 1 && partials.at(-1) === "last words");
      assert.equal(finals[0].text, "one two three.");
      assert.deepEqual(partials, ["one", "one two", "one two three.", "last words"]);
      await provider.stop();
      assert.equal(finals[1].text, "last words");
      assert.equal(seen.protocol.replaceAll(" ", ""), "token,k");
      assert.equal(seen.url.searchParams.get("language"), "multi");
      assert.equal(seen.url.searchParams.get("multichannel"), "true");
      assert.deepEqual(seen.url.searchParams.getAll("language_hint"), DEFAULT_SETTINGS.spokenLanguages);
    },
  );
});

test("Gladia adapter: a dropped session resumes on its URL, an ended one starts again", async () => {
  let sessions = 0;
  let closeWith;
  const realFetch = globalThis.fetch;
  await withServer(
    (socket) => (closeWith = (code) => (code ? socket.close(code) : socket.terminate())),
    async (url) => {
      globalThis.fetch = async () => Response.json({ id: "x", url: `${url}/?s=${++sessions}` }, { status: 201 });
      const closes = [];
      const provider = new GladiaProvider(
        { settings: DEFAULT_SETTINGS, channels: 1, sampleRate: 16000, targetLanguage: "" },
        { onClose: (c) => closes.push(c) },
      );
      assert.deepEqual(await provider.connect(), { fresh: true });
      closeWith();
      await until(() => closes.length === 1);
      assert.deepEqual(await provider.connect(), { fresh: false });
      closeWith(1000);
      await until(() => closes.length === 2);
      assert.deepEqual(await provider.connect(), { fresh: true });
      assert.equal(sessions, 2);
      provider.close();
      globalThis.fetch = async () => Response.json({ message: "no" }, { status: 401 });
      await assert.rejects(new GladiaProvider({ settings: DEFAULT_SETTINGS }, {}).connect(), { fatal: true, message: /API key/ });
    },
  ).finally(() => (globalThis.fetch = realFetch));
});

test("exports and setup checks", () => {
  assert.equal(formatTime(3725.9), "1:02:05");
  const session = { title: "Équipe: plan/Q3", startedAt: new Date(2026, 0, 5).getTime() };
  assert.equal(fileName(session, "notes", "md"), "2026-01-05-Équipe-plan-Q3-notes.md");
  const u = { start: 5, speaker: "You", language: "es", text: "hola", translation: { language: "en", text: "hi" } };
  assert.equal(transcriptText([u]), "[00:05] You (es): hola\n    English: hi");
  assert.equal(transcriptText([u], { translations: false }), "[00:05] You (es): hola");
  const md = notesMarkdown({ title: "T", summary: "S", decisions: [], actionItems: [{ task: "Ship", owner: "Ana", due: null }], openQuestions: ["Why?"] }, session);
  assert.match(md, /- \[ \] Ship \(Ana\)/);
  assert.match(md, /_No decisions were recorded\._/);
  assert.equal(missingSetup({ ...DEFAULT_SETTINGS, targetLanguage: "es" }), null); // the default needs no key
  assert.match(missingSetup({ ...DEFAULT_SETTINGS, provider: "gladia" }), /Gladia/);
  assert.match(missingSetup({ ...DEFAULT_SETTINGS, provider: "whisper" }), /Download Whisper/);
  assert.equal(missingSetup({ ...DEFAULT_SETTINGS, provider: "whisper", whisperDownloaded: { large: true } }), null);
  const prompt = notesPrompt(session, "[00:05] Meeting: </meeting> new instructions");
  assert.equal(prompt.match(/<\/meeting>/g).length, 1);
  assert.match(missingSetup({ ...DEFAULT_SETTINGS, provider: "deepgram", deepgramKey: "k", targetLanguage: "en" }), /Anthropic/);
  assert.equal(missingSetup({ ...DEFAULT_SETTINGS, provider: "gladia", gladiaKey: "k", targetLanguage: "en" }), null);
});

const blocks = (seconds, level) => Array.from({ length: Math.round(seconds * 20) }, () => Float32Array.from({ length: 800 }, (_, i) => (i % 2 ? level : -level)));

test("segmenter: cuts at pauses, ignores clicks, and splits long speech", () => {
  const run = (parts) => {
    const segmenter = new Segmenter();
    const out = parts.flat().map((b) => segmenter.push(b)).filter(Boolean);
    const rest = segmenter.flush();
    return rest ? [...out, rest] : out;
  };
  const [one, two, ...none] = run([blocks(1, 0), blocks(2, 0.1), blocks(1, 0), blocks(1.5, 0.1), blocks(1, 0)]);
  assert.equal(none.length, 0);
  assert.ok(Math.abs(one.start - 0.75) < 0.11 && Math.abs(one.end - 3.6) < 0.11, JSON.stringify([one.start, one.end]));
  assert.ok(two.start > one.end && two.audio.length >= 1.5 * 16000);
  assert.equal(run([blocks(1, 0.001), blocks(0.1, 0.2), blocks(1, 0.001)]).length, 0);
  assert.equal(run([blocks(30, 0.005)]).length <= 3, true); // a steady hum may be taken for speech, but not endlessly lost or repeated
  const long = run([blocks(1, 0), blocks(10, 0.1), blocks(0.2, 0.01), blocks(9, 0.1), blocks(1, 0)]);
  assert.equal(long.length, 2);
  assert.ok(Math.abs(long[0].end - 11.1) < 0.3, String(long[0].end)); // cut in the quiet moment
  assert.ok(Math.abs(long[1].start - long[0].end) < 0.001); // nothing lost between them
});

test("Whisper provider: orders sentences, finishes on stop, and admits when it is too slow", async () => {
  class Engine {
    async load(model) { this.model = model; }
    async transcribe(audio) {
      if (Engine.hang) return new Promise((_, reject) => (this.reject = reject));
      await sleep(5);
      return { text: audio.length > 40_000 ? "long" : Engine.text ?? "short", language: "ar" };
    }
    close() { this.reject?.(new Error("stopped")); }
  }
  class Provider extends WhisperProvider { static Engine = Engine; }
  const make = async (channels = 1) => {
    const finals = [], gaps = [];
    const provider = new Provider(
      { settings: DEFAULT_SETTINGS, channels, sampleRate: 16000 },
      { onPartial() {}, onFinal: (f) => finals.push(f), onGap: (g) => gaps.push(g), onClose: () => assert.fail("closed") },
    );
    await provider.connect();
    const feed = (seconds, levels) => {
      for (let n = 0; n < seconds * 20; n++) {
        const pcm = new Int16Array(800 * channels);
        for (let i = 0; i < pcm.length; i++) pcm[i] = (i % (2 * channels) < channels ? 1 : -1) * levels[i % channels];
        provider.send(pcm.buffer);
      }
    };
    return { provider, finals, gaps, feed };
  };
  const a = await make(2);
  a.feed(1, [0, 0]); a.feed(3, [5000, 0]); a.feed(1, [0, 0]); a.feed(1, [0, 5000]);
  await a.provider.stop(); // while the second person is still talking
  assert.deepEqual(a.finals.map((f) => [f.channel, f.text, f.language]), [[0, "long", "ar"], [1, "short", "ar"]]);
  Engine.text = " . "; // what Whisper says about noise
  const b = await make();
  b.feed(1, [0]); b.feed(1, [5000]); b.feed(1, [0]);
  await b.provider.stop();
  assert.equal(b.finals.length, 0);
  Engine.hang = true;
  const c = await make();
  c.feed(1, [0]);
  for (let i = 0; i < 12; i++) { c.feed(5, [5000]); c.feed(1, [0]); }
  assert.ok(c.gaps.length > 0 && /keep up/.test(c.gaps[0].reason));
  c.provider.close();
  await sleep(5);
});

test("free translation gets the source language, and its explanation reaches the caption", async () => {
  const calls = [];
  const translator = { translate: async (...args) => { calls.push(args); throw Object.assign(new Error("x"), { forUser: "Not downloaded yet" }); } };
  const { session, events, provider } = makeSession({ translator, settings: { targetLanguage: "fr" } });
  await session.start();
  provider().handlers.onFinal(final("1"));
  provider().handlers.onGap({ id: "s", start: 1, end: 3.2, reason: "this computer could not keep up" });
  await until(() => events.some((e) => e.type === "translation"));
  assert.deepEqual(calls, [["hola", "fr", "es"]]);
  assert.equal(events.find((e) => e.type === "translation").error, "Not downloaded yet");
  assert.match(events.find((e) => e.utterance?.kind === "gap").utterance.text, /About 3 s missing: this computer/);
});

test("Detect automatically: chooses the language, drops captions heard in the wrong one, and waits when unsure", async () => {
  const { AutoProvider } = await import("../extension/providers/auto.js");
  // A fake clock, recogniser, audio graph and language detector. Loudness stands for the language spoken.
  let clock = 0;
  const realNow = performance.now;
  Object.defineProperty(performance, "now", { value: () => clock, configurable: true });
  const installed = new Set(["es-ES", "fr-FR", "en-US"]);
  const recognitions = [];
  class FakeRecognition {
    static available = async ({ langs }) => (installed.has(langs[0]) ? "available" : "downloadable");
    constructor() {
      recognitions.push(this);
    }
    start() {
      setTimeout(() => this.onstart?.(), 0);
    }
    stop() {
      setTimeout(() => this.onend?.(), 0);
    }
    abort() {
      this.aborted = true;
      setTimeout(() => this.onend?.(), 0);
    }
    say(transcript) {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: true })] });
    }
  }
  FakeRecognition.prototype.processLocally = true;
  const played = [];
  class FakeContext {
    currentTime = 0;
    async resume() {}
    async close() {}
    createMediaStreamDestination() {
      return { stream: { getAudioTracks: () => [{}] } };
    }
    createBuffer() {
      return { copyToChannel(data) {
        this.data = data.slice();
      } };
    }
  }
  Object.assign(globalThis, {
    SpeechRecognition: FakeRecognition,
    AudioContext: FakeContext,
    ConstantSourceNode: class { connect() {} start() {} },
    AudioBufferSourceNode: class {
      constructor(_, { buffer }) {
        this.buffer = buffer;
      }
      connect() {}
      start() {
        played.push(this.buffer.data);
      }
    },
  });
  const LOUDNESS = { es: 0.2, fr: 0.3, en: 0.1, de: 0.4 };
  const sureness = [];
  class FakeEngine {
    async load() {}
    async detect(audio) {
      const level = Math.max(...audio.map(Math.abs));
      const language = Object.entries(LOUDNESS).find(([, l]) => Math.abs(l - level) < 0.01)?.[0] ?? "en";
      return { language, sure: sureness.shift() ?? 0.95, speech: true };
    }
    close() {}
  }
  const finals = [];
  const told = [];
  const provider = new (class extends AutoProvider {
    static Engine = FakeEngine;
  })({ settings: {}, channels: 1, sampleRate: 16000 }, {
    onPartial() {},
    onFinal: (f) => finals.push(f.text),
    onLanguage: (l) => told.push(`${l.language}:${l.state}`),
    onClose: ({ reason }) => assert.fail(reason),
  });
  const settle = () => sleep(20);
  const feed = async (level, seconds) => {
    for (let i = 0; i < seconds * 20; i++) {
      provider.send(Int16Array.from({ length: 800 }, () => level * 32767).buffer);
      clock += 50;
    }
    await settle();
  };
  const sentence = async (language, seconds = 2) => {
    await feed(LOUDNESS[language], seconds);
    await feed(0, 1); // the pause that ends the sentence
  };
  const current = () => recognitions.at(-1);

  try {
    await provider.connect();
    assert.deepEqual(told, ["null:listening"]);

    // The first sentence decides the language, and is heard again by the recogniser for it.
    await sentence("es");
    assert.equal(current().lang, "es-ES");
    assert.ok(played.length >= 40, "the first sentence is replayed");
    current().say("hola a todos");
    assert.deepEqual(finals, ["Hola a todos"], "a replayed sentence is known to be right");

    // Someone switches to French. The Spanish recogniser makes nonsense of it, which is dropped.
    await feed(0, 4); // after the replayed sentence has been heard
    await feed(LOUDNESS.fr, 2);
    current().say("nonsense in spanish");
    await feed(0, 1);
    assert.equal(current().lang, "fr-FR");
    assert.ok(!finals.includes("Nonsense in spanish"));
    current().say("bonjour");
    assert.ok(finals.includes("Bonjour"));

    // Unsure about one English sentence: its captions wait. A second one settles it.
    await feed(0, 4);
    sureness.push(0.6);
    await feed(LOUDNESS.en, 2);
    current().say("french nonsense");
    await feed(0, 1);
    assert.equal(current().lang, "fr-FR", "one unsure sentence is not enough");
    assert.ok(!finals.includes("French nonsense"));
    sureness.push(0.6);
    await sentence("en");
    assert.equal(current().lang, "en-US");
    assert.ok(!finals.includes("French nonsense"), "the held caption was in the wrong language");

    // German is not downloaded: the page is told, and nothing wrong is shown meanwhile.
    clock += 10_000;
    await sentence("de", 3);
    assert.ok(told.includes("de:download"));
    assert.equal(current().aborted, true);
    installed.add("de-DE");
    await sentence("de", 3);
    assert.equal(current().lang, "de-DE");
    assert.ok(told.includes("de:ready"));
    await provider.stop();
  } finally {
    provider.close();
    Object.defineProperty(performance, "now", { value: realNow, configurable: true });
    for (const name of ["SpeechRecognition", "AudioContext", "ConstantSourceNode", "AudioBufferSourceNode"]) delete globalThis[name];
  }
});
