import { createHmac, timingSafeEqual } from "node:crypto";
import { readRequestJson } from "../src/api.js";
import { readElevenLabsKey } from "./managed.mjs";

const lifetime = 30 * 60 * 1000;
const voiceId = /^[a-zA-Z0-9_-]{1,100}$/;

export function voiceConfig(env = process.env) {
  const key = env.ELEVENLABS_API_KEY?.trim();
  const voices = (env.ELEVENLABS_VOICE_IDS || "").split(",").map(id => id.trim()).filter(Boolean);
  return key && voices.length && voices.every(id => voiceId.test(id)) ? { key, voices } : null;
}

export async function readVoiceConfig() {
  const ids = process.env.ELEVENLABS_VOICE_IDS;
  if (!ids) return null;
  return voiceConfig({ ELEVENLABS_API_KEY: await readElevenLabsKey(), ELEVENLABS_VOICE_IDS: ids });
}

function signature(key, text, language, voice, expires) {
  return createHmac("sha256", key).update(JSON.stringify(["nara-speech-v1", text, language, voice, expires])).digest();
}

// Only a completed NARA turn can authorize synthesis against the site's account.
export function authorizeSpeech(config, text, language, speaker = 0) {
  if (!config) return undefined;
  const index = Number.isSafeInteger(speaker) && speaker >= 0 ? speaker : 0;
  const voice = config.voices[index % config.voices.length];
  const expires = Date.now() + lifetime;
  return { voice, expires, proof: signature(config.key, text, language, voice, expires).toString("hex") };
}

export async function streamSpeech(request, config, reserve, upstream = fetch) {
  const reject = status => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reject(405);
  if (!config) return reject(503);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reject(403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reject(415);
  const { body: payload, error } = await readRequestJson(request, 8192);
  if (error) return error;
  const { text, language, speech } = payload || {};
  if (typeof text !== "string" || !text.length || text.length > 600 || !["id", "en"].includes(language)) return reject(400);
  if (!speech || !config.voices.includes(speech.voice) || !Number.isSafeInteger(speech.expires) ||
      speech.expires <= Date.now() || typeof speech.proof !== "string" || !/^[a-f0-9]{64}$/.test(speech.proof)) return reject(403);
  const expected = signature(config.key, text, language, speech.voice, speech.expires);
  if (!timingSafeEqual(expected, Buffer.from(speech.proof, "hex"))) return reject(403);
  try {
    if (!await reserve()) return reject(429);
    const url = "https://api.elevenlabs.io/v1/text-to-speech/" + speech.voice + "/stream?output_format=pcm_24000";
    const response = await upstream(url, {
      method: "POST",
      headers: { "xi-api-key": config.key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model_id: "eleven_flash_v2_5", language_code: language, text,
        voice_settings: { stability: .48, similarity_boost: .74, speed: .98, use_speaker_boost: false }
      }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)])
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return reject(response.status === 429 ? 429 : 502);
    }
    return new Response(response.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  } catch { return reject(503); }
}
