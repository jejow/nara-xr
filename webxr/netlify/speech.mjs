import { createHmac, timingSafeEqual } from "node:crypto";
import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import { isTurnKind, normalizeSpeechStyle, readRequestJson } from "../src/api.js";
import { elevenSpeechRequest, readVoiceConfig } from "./elevenlabs.mjs";
import { voxConfig, voxSpeechRequest } from "./voxcpm.mjs";

const lifetime = 30 * 60 * 1000;
const avatarsById = new Map(catalog.entries.map(profile => [profile.id, profile]));
const avatarsByPortrait = new Map(catalog.entries.map(profile => [profile.portrait, profile]));
const pcmTypes = new Set(["audio/pcm", "application/octet-stream"]);

export async function readSpeechConfig() {
  return { vox: voxConfig(), eleven: await readVoiceConfig() };
}

function signature(key, text, language, speech) {
  const { provider, voice, expires, style, kind } = speech;
  const fields = provider === "vox" ? ["nara-voxcpm-v1", text, language, voice, expires, style]
    : ["nara-speech-v1", text, language, voice, expires];
  if (provider === "vox" && kind !== undefined) fields.push(kind);
  return createHmac("sha256", key).update(JSON.stringify(fields)).digest();
}

// Only completed audience turns can authorize synthesis on the shared service.
export function authorizeSpeech(services, text, language, speaker = 0, style, kind) {
  if (!["id", "en"].includes(language)) return undefined;
  const profile = avatarsById.get(speaker) || avatarsByPortrait.get(speaker);
  if (!profile) return undefined;
  const expires = Date.now() + lifetime;
  const vox = services?.vox;
  const eleven = services?.eleven;
  const voice = vox ? profile.id : eleven?.languages.get(language)?.select(profile);
  if (!voice) return undefined;
  const ticket = vox ? { provider: "vox", voice, expires, style: normalizeSpeechStyle(style), kind: isTurnKind(kind) ? kind : "question" }
    : { voice, expires };
  return { ...ticket, proof: signature((vox || eleven).key, text, language, ticket).toString("hex") };
}

export async function streamSpeech(request, services, reserve, upstream = fetch) {
  const reject = status => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reject(405);
  if (!services?.vox && !services?.eleven) return reject(503);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reject(403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reject(415);
  const { body: payload, error } = await readRequestJson(request, 8192);
  if (error) return error;
  const { text, language, speech } = payload || {};
  if (typeof text !== "string" || !text.length || text.length > 600 || !["id", "en"].includes(language)) return reject(400);
  if (!speech || !Number.isSafeInteger(speech.expires) || speech.expires <= Date.now() ||
      typeof speech.proof !== "string" || !/^[a-f0-9]{64}$/.test(speech.proof)) return reject(403);

  const isVox = speech.provider === "vox";
  const backend = isVox ? services.vox : speech.provider === undefined ? services.eleven : null;
  const profile = isVox && avatarsById.get(speech.voice);
  const allowed = isVox
    ? profile && speech.style === normalizeSpeechStyle(speech.style) && (speech.kind === undefined || isTurnKind(speech.kind))
    : backend?.languages.get(language)?.voiceIds.has(speech.voice);
  if (!backend || !allowed) return reject(403);
  const expected = signature(backend.key, text, language, speech);
  if (!timingSafeEqual(expected, Buffer.from(speech.proof, "hex"))) return reject(403);

  try {
    if (!await reserve()) return reject(429);
    const settings = isVox ? voxSpeechRequest(backend, text, language, profile, speech.style, speech.kind)
      : elevenSpeechRequest(backend, text, language, speech.voice);
    const response = await upstream(settings.url, {
      method: "POST",
      redirect: "error",
      headers: { ...settings.headers, "Content-Type": "application/json" },
      body: JSON.stringify(settings.payload),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)])
    });
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || !response.body || (isVox && !pcmTypes.has(type))) {
      await response.body?.cancel();
      return reject(response.status === 429 ? 429 : 502);
    }
    return new Response(response.body, { headers: {
      "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
      "X-Nara-Sample-Rate": isVox ? "48000" : "24000"
    } });
  } catch { return reject(503); }
}
