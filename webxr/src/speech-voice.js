import * as piper from "@mintplex-labs/piper-tts-web";
import runtimeModule from "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url";
import runtimeBinary from "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url";

const indonesianVoice = "id_ID-news_tts-medium";
const compactVoice = indonesianVoice + "-q8";
const modelDir = "id/id_ID/news_tts/medium/";
const modelSources = new Map();
for (const [voice, directory] of [
  [indonesianVoice, "https://huggingface.co/rhasspy/piper-voices/resolve/main/" + modelDir],
  [compactVoice, "https://huggingface.co/okasi/piper-indonesian-news-tts-onnx-q8/resolve/2115c4b78e65fa224cb5aac1aad73f9e054a7f23/"]
]) {
  piper.PATH_MAP[voice] = modelDir + voice + ".onnx";
  modelSources.set(piper.HF_BASE + "/" + piper.PATH_MAP[voice], directory + voice + ".onnx");
}

// Both versions use Piper's Indonesian voice config, with separate model caches.
const fetchModel = self.fetch.bind(self);
self.fetch = (input, options) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const configFile = url.endsWith(".onnx.json");
  const source = modelSources.get(configFile ? url.slice(0, -5) : url);
  if (!source) return fetchModel(input, options);
  const response = fetchModel(configFile ? source + ".json" : source, options);
  if (!configFile) return response;
  return response.then(async result => {
    if (!result.ok) return result;
    const config = await result.json();
    return Response.json({ ...config, speaker_id_map: config.speaker_id_map || {} });
  });
};

const wasmPaths = {
  ...piper.TtsSession.WASM_LOCATIONS,
  onnxWasm: { mjs: new URL(runtimeModule, self.location.origin).href,
    wasm: new URL(runtimeBinary, self.location.origin).href }
};

let queue = Promise.resolve();
let session;
let currentVoice;
let primed = false;
self.onmessage = ({ data: { id, text, voice, warm } }) => {
  queue = queue.then(async () => {
    try {
      const report = (progress) => {
        if (progress.total) self.postMessage({ id, status: "progress", percent: Math.round(100 * progress.loaded / progress.total) });
      };
      if (!session || currentVoice !== voice) {
        session = undefined;
        const load = voiceId => piper.TtsSession.create({ voiceId, progress: report, wasmPaths });
        session = voice === indonesianVoice ? await load(compactVoice).catch(() => load(voice)) : await load(voice);
        currentVoice = voice;
        primed = false;
      }
      if (warm && !primed) await session.predict(voice === indonesianVoice ? "Halo." : "Ready.");
      const audio = warm ? undefined : await session.predict(text);
      primed = true;
      self.postMessage({ id, status: "done", audio });
    } catch {
      self.postMessage({ id, status: "error" });
    }
  });
};
