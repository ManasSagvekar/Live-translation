// The versions are fixed and every file is checked, so what runs is exactly what was tested.
export const WHISPER = {
  // Only tells which language is spoken, for Detect automatically. Chrome does the captions.
  base: {
    id: "onnx-community/whisper-base",
    revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c",
    dtype: { encoder_model: "fp16", decoder_model_merged: "int8" },
    // The decoder runs one step per sentence, which the processor does quickly.
    device: { encoder_model: "webgpu", decoder_model_merged: "wasm" },
    detectOnly: true,
    bytes: 99_000_000,
    sha256: {
      "added_tokens.json": "9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1",
      "config.json": "f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b",
      "generation_config.json": "61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0",
      "merges.txt": "2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6",
      "normalizer.json": "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd",
      "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
      "quantize_config.json": "6e0e27f293a5c17ff2ca8046f06079c0120aa2ede6456faac8ec4b3203471a55",
      "special_tokens_map.json": "e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691",
      "tokenizer.json": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
      "tokenizer_config.json": "2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573",
      "vocab.json": "50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a",
      "onnx/encoder_model_fp16.onnx": "ffba51b20185377c1b89362b1128148d0132de936a32b200af973da2a11a5369",
      "onnx/decoder_model_merged_int8.onnx": "fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b",
    },
  },
  small: {
    id: "onnx-community/whisper-small",
    revision: "36050c46d777d46dc4b5f43f6d90574fc38f8732",
    dtype: { encoder_model: "fp16", decoder_model_merged: "q4" },
    bytes: 410_000_000,
    sha256: {
      "added_tokens.json": "9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1",
      "config.json": "457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18",
      "generation_config.json": "f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0",
      "normalizer.json": "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd",
      "onnx/decoder_model_merged_q4.onnx": "795c61b344576719c2b249cc9911c78b4cc552c8c6a5407be21a3380a0791b13",
      "onnx/encoder_model_fp16.onnx": "5549cd8666ff4b694ceb128bfa48b95bdcceec29075cf2c2212f90002cc058de",
      "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
      "quantize_config.json": "6e0e27f293a5c17ff2ca8046f06079c0120aa2ede6456faac8ec4b3203471a55",
      "special_tokens_map.json": "e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691",
      "tokenizer.json": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
      "tokenizer_config.json": "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
      "vocab.json": "50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a",
    },
  },
  large: {
    id: "onnx-community/whisper-large-v3-turbo",
    revision: "360ebcde2559d60bb474678be3c1de9ef347d01a",
    dtype: { encoder_model: "q4f16", decoder_model_merged: "q4f16" },
    bytes: 564_000_000,
    sha256: {
      "added_tokens.json": "3c51f66c4c21f9e126970078f11ae77a78c74aee8df606ee9daba86e467108e0",
      "config.json": "35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1",
      "generation_config.json": "16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f",
      "normalizer.json": "bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd",
      "onnx/decoder_model_merged_q4f16.onnx": "45981cdd958a4c8e1447839850d2e6e27e30974ccbe31b4a1e5ebe9ad8965a5f",
      "onnx/encoder_model_q4f16.onnx": "aafd3383f1aa372db0825a885730ebbbae7e34871ec0460428663c69641a63d0",
      "preprocessor_config.json": "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
      "quantize_config.json": "8da6e4e50ef7c210ba66a98a4256e6d60e38cef8a9a9c74d327251aaf4e78767",
      "special_tokens_map.json": "baea4ea09372eb4fca86b4e4346139fd73cb807d5087e9de0948e971739c3e74",
      "tokenizer.json": "6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca",
      "tokenizer_config.json": "844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389",
      "vocab.json": "e2aa043ef015641d363d8288e7c241c85e36a5c761fb303598e0710233344387",
    },
  },
};

const allowed = new Map(
  Object.values(WHISPER).flatMap(({ id, revision, sha256 }) =>
    Object.entries(sha256).map(([file, hash]) => [`https://huggingface.co/${id}/resolve/${revision}/${file}`, hash]),
  ),
);

/** A fetch() that hands over a model file only when it is one of the files above, unchanged. */
export function verifiedFetch(realFetch, onProgress = () => {}) {
  return async (url, options) => {
    const response = await realFetch(url, options);
    // Missing optional files carry no content. Range requests only ask for a file's size, and the library ignores their content.
    if (!response.ok || new Headers(options?.headers).has("range")) return response;
    const expected = allowed.get(String(url));
    if (!expected) throw new Error("An unexpected file was refused.");
    const total = Number(response.headers.get("content-length"));
    const chunks = [];
    let loaded = 0;
    for await (const chunk of response.body) {
      chunks.push(chunk);
      onProgress({ file: String(url), loaded: (loaded += chunk.length), total });
    }
    const body = new Blob(chunks);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await body.arrayBuffer()));
    if ([...digest].map((b) => b.toString(16).padStart(2, "0")).join("") !== expected) {
      throw new Error("The download is damaged or was tampered with, so it was refused.");
    }
    return new Response(body, { headers: { "Content-Length": String(body.size) } });
  };
}
