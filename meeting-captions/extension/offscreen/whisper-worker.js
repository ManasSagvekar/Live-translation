// Runs OpenAI's Whisper on this computer's graphics card. In a worker, so that
// recognising speech never interrupts the meeting's sound.
import { AutoProcessor, AutoTokenizer, Tensor, WhisperForConditionalGeneration, env } from "../vendor/transformers.js";
import { WHISPER, verifiedFetch } from "../lib/whisper-model.js";

env.allowLocalModels = false;
env.useWasmCache = false; // the runtime is already inside the extension
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL("../vendor/ort-wasm-simd-threaded.asyncify.mjs", import.meta.url).href,
  wasm: new URL("../vendor/ort-wasm-simd-threaded.asyncify.wasm", import.meta.url).href,
};

const NO_SPEECH = 0.6; // Whisper invents text for noise, so skip what it thinks is not speech
let parts;

async function load({ model: size }) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("Whisper needs a graphics card that Chrome can use.");
  const chosen = WHISPER[size];
  const { id, revision, dtype, device = "webgpu", detectOnly } = chosen;
  const sizes = new Map();
  const onProgress = (p) => {
    sizes.set(p.file, [p.loaded, p.total]);
    const [loaded, total] = [...sizes.values()].reduce((sum, [a, b]) => [sum[0] + a, sum[1] + b], [0, 0]);
    // Small files come first, so a share of the files seen so far would jump to 100%.
    postMessage({ type: "progress", loaded, total: Math.max(total, chosen.bytes) });
  };
  env.fetch = verifiedFetch((...args) => fetch(...args), onProgress);
  const [processor, tokenizer, model] = await Promise.all([
    AutoProcessor.from_pretrained(id, { revision }),
    detectOnly ? null : AutoTokenizer.from_pretrained(id, { revision }),
    WhisperForConditionalGeneration.from_pretrained(id, { revision, dtype, device }),
  ]);
  const { lang_to_id, decoder_start_token_id, no_timestamps_token_id } = model.generation_config;
  const languageIds = new Map(Object.entries(lang_to_id).map(([token, n]) => [token.slice(2, -2), n]));
  const noSpeechId = no_timestamps_token_id - 1; // the order is the same in every Whisper vocabulary
  parts = { processor, tokenizer, model, languageIds, noSpeechId, start: BigInt(decoder_start_token_id) };
  // The first run prepares the graphics card, which is slow. The second shows the real speed.
  if (detectOnly) {
    await detect(new Float32Array(16_000), ["en"]);
    const before = performance.now();
    await detect(new Float32Array(16_000), ["en"]);
    return { seconds: (performance.now() - before) / 1000 };
  }
  const sentence = { min_new_tokens: 15, max_new_tokens: 15 };
  await transcribe(new Float32Array(16_000), ["en"], sentence);
  const before = performance.now();
  await transcribe(new Float32Array(16_000), ["en"], sentence);
  return { seconds: (performance.now() - before) / 1000, graphics: [adapter.info.vendor, adapter.info.architecture].filter(Boolean).join(" ") };
}

/** One step of the decoder gives both the language and whether this is speech at all. */
async function firstStep(audio, languages) {
  const { processor, model, languageIds, noSpeechId, start } = parts;
  const { input_features } = await processor(audio);
  // The slow step. The library does it inside generate(), but running it here lets both steps share it.
  const { encoder_outputs } = await model._prepare_encoder_decoder_kwargs_for_generation({
    model_inputs: { input_features },
    generation_config: model.generation_config,
  });
  const first = await model({ encoder_outputs, decoder_input_ids: new Tensor("int64", [start], [1, 1]) });
  const scores = first.logits.data;
  const allowed = languages.filter((code) => languageIds.has(code));
  const candidates = allowed.length ? allowed : [...languageIds.keys()];
  const language = candidates.reduce((best, code) => (scores[languageIds.get(code)] > scores[languageIds.get(best)] ? code : best));
  // How sure it is, among the languages it could choose from.
  const top = Math.max(...candidates.map((code) => scores[languageIds.get(code)]));
  const sum = candidates.reduce((total, code) => total + Math.exp(scores[languageIds.get(code)] - top), 0);
  return { input_features, encoder_outputs, language, sure: 1 / sum, speech: probability(scores, noSpeechId) <= NO_SPEECH };
}

/** Which language is spoken, how sure that is (0 to 1), and whether it is speech at all. */
async function detect(audio, languages) {
  const { encoder_outputs, language, sure, speech } = await firstStep(audio, languages);
  encoder_outputs.dispose();
  return { language, sure, speech };
}

async function transcribe(audio, languages, trial = null) {
  const { tokenizer, model } = parts;
  const { input_features, encoder_outputs, language, speech } = await firstStep(audio, languages);
  if (!trial && !speech) {
    encoder_outputs.dispose();
    return { text: "", language };
  }
  const output = await model.generate({ input_features, encoder_outputs, language, task: "transcribe", max_new_tokens: 200, ...trial });
  encoder_outputs.dispose();
  return { text: tokenizer.batch_decode(output, { skip_special_tokens: true })[0].trim(), language };
}

function probability(scores, index) {
  let max = -Infinity;
  for (const s of scores) if (s > max) max = s;
  let sum = 0;
  for (const s of scores) sum += Math.exp(s - max);
  return Math.exp(scores[index] - max) / sum;
}

let work = Promise.resolve();
onmessage = ({ data }) => {
  work = work.then(async () => {
    try {
      const result =
        data.type === "load" ? await load(data) : data.type === "detect" ? await detect(data.audio, data.languages) : await transcribe(data.audio, data.languages);
      postMessage({ type: "done", id: data.id, ...result });
    } catch (error) {
      postMessage({ type: "failed", id: data.id, error: error.message });
    }
  });
};
