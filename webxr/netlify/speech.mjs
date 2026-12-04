import { createHmac, timingSafeEqual } from "node:crypto";
import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import { isTurnKind, normalizeSpeechStyle, readRequestJson } from "../src/api.js";
import { voxSpeechRequest } from "./voxcpm.mjs";

const lifetime = 30 * 60 * 1000;
const avatarsById = new Map(catalog.entries.map(profile => [profile.id, profile]));
const avatarsByPortrait = new Map(catalog.entries.map(profile => [profile.portrait, profile]));
const pcmTypes = new Set(["audio/pcm", "application/octet-stream"]);

function signature(key, text, language, speech) {
  const { voice, expires, style, kind } = speech;
  const fields = ["nara-voxcpm-v1", text, language, voice, expires, style, kind];
  return createHmac("sha256", key).update(JSON.stringify(fields)).digest();
}

// Only completed audience turns can authorize synthesis on the shared service.
export function authorizeSpeech(vox, text, language, speaker = 0, style, kind) {
  if (!vox || !["id", "en"].includes(language)) return undefined;
  const profile = avatarsById.get(speaker) || avatarsByPortrait.get(speaker);
  if (!profile) return undefined;
  const expires = Date.now() + lifetime;
  const ticket = { provider: "vox", voice: profile.id, expires, style: normalizeSpeechStyle(style), kind: isTurnKind(kind) ? kind : "question" };
  return { ...ticket, proof: signature(vox.key, text, language, ticket).toString("hex") };
}

export async function streamSpeech(request, vox, reserve, upstream = fetch) {
  const reject = status => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reject(405);
  if (!vox) return reject(503);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reject(403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reject(415);
  const { body: payload, error } = await readRequestJson(request, 8192);
  if (error) return error;
  const { text, language, speech } = payload || {};
  if (typeof text !== "string" || !text.length || text.length > 600 || !["id", "en"].includes(language)) return reject(400);
  if (!speech || !Number.isSafeInteger(speech.expires) || speech.expires <= Date.now() ||
      typeof speech.proof !== "string" || !/^[a-f0-9]{64}$/.test(speech.proof)) return reject(403);

  const profile = avatarsById.get(speech.voice);
  if (speech.provider !== "vox" || !profile || speech.style !== normalizeSpeechStyle(speech.style) || !isTurnKind(speech.kind)) return reject(403);
  const expected = signature(vox.key, text, language, speech);
  if (!timingSafeEqual(expected, Buffer.from(speech.proof, "hex"))) return reject(403);

  try {
    if (!await reserve()) return reject(429);
    const settings = voxSpeechRequest(vox, text, language, profile, speech.style, speech.kind);
    const response = await upstream(settings.url, {
      method: "POST",
      redirect: "error",
      headers: { ...settings.headers, "Content-Type": "application/json" },
      body: JSON.stringify(settings.payload),
      // Leave time for the Function to finish within Netlify's 60-second limit.
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(51000)])
    });
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || !response.body || !pcmTypes.has(type)) {
      await response.body?.cancel();
      return reject(response.status === 429 ? 429 : 502);
    }
    const bufferFull = response.headers.get("X-Nara-Audio-Buffer") === "full";
    return new Response(response.body, { headers: {
      "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
      "X-Nara-Sample-Rate": "48000",
      ...(bufferFull && { "X-Nara-Audio-Buffer": "full" })
    } });
  } catch { return reject(503); }
}
