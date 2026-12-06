import { createHmac, timingSafeEqual } from "node:crypto";
import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import { isTurnKind, normalizeSpeechStyle, readRequestJson } from "../src/api.js";
import { elevenLabsConfig, elevenLabsRequest } from "./elevenlabs.mjs";
import { readManagedElevenLabsKey } from "./managed.mjs";
import { pcmRate } from "../src/voice-cast.js";

const lifetime = 30 * 60 * 1000;
const avatarsById = new Map(catalog.entries.map(profile => [profile.id, profile]));
const avatarsByPortrait = new Map(catalog.entries.map(profile => [profile.portrait, profile]));
const pcmTypes = new Set(["audio/pcm", "application/octet-stream"]);
let libraryAccessBlocked;

function signature(key, text, language, speech) {
  const { voice, expires, style, kind } = speech;
  const fields = ["nara-eleven-v1", text, language, voice, expires, style, kind];
  return createHmac("sha256", key).update(JSON.stringify(fields)).digest();
}

export async function readSpeechConfig() {
  return elevenLabsConfig(await readManagedElevenLabsKey());
}

// Only completed audience turns can authorize synthesis on the shared service.
export function authorizeSpeech(voiceConfig, text, language, speaker = 0, style, kind) {
  if (!voiceConfig || !["id", "en"].includes(language)) return undefined;
  const profile = avatarsById.get(speaker) || avatarsByPortrait.get(speaker);
  if (!profile) return undefined;
  const expires = Date.now() + lifetime;
  const ticket = { provider: "eleven", voice: profile.id, expires,
    style: normalizeSpeechStyle(style), kind: isTurnKind(kind) ? kind : "question" };
  return { ...ticket, proof: signature(voiceConfig.key, text, language, ticket).toString("hex") };
}

export async function streamSpeech(request, voiceConfig, reserve, upstream = fetch) {
  const reject = status => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reject(405);
  if (!voiceConfig) return reject(503);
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
  if (speech.provider !== "eleven" || !profile ||
      speech.style !== normalizeSpeechStyle(speech.style) || !isTurnKind(speech.kind)) return reject(403);
  const expected = signature(voiceConfig.key, text, language, speech);
  if (!timingSafeEqual(expected, Buffer.from(speech.proof, "hex"))) return reject(403);

  try {
    if (!await reserve()) return reject(429);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)]);
    const synthesize = shared => {
      const settings = elevenLabsRequest(voiceConfig, text, language, profile, speech.style, speech.kind, shared);
      return upstream(settings.url, { method: "POST", redirect: "error", signal,
        headers: { ...settings.headers, "Content-Type": "application/json" }, body: JSON.stringify(settings.payload) });
    };
    let shared = libraryAccessBlocked?.key === voiceConfig.key && libraryAccessBlocked.until > Date.now();
    let response = await synthesize(shared);
    if (!shared && [402, 404].includes(response.status)) {
      const { detail } = await response.json().catch(() => ({})) || {};
      const needsLibraryPlan = response.status === 402 && (detail?.status === "paid_plan_required" ||
        /free users cannot use library voices/i.test(detail?.message || ""));
      if (needsLibraryPlan) libraryAccessBlocked = { key: voiceConfig.key, until: Date.now() + 10 * 60 * 1000 };
      if ((needsLibraryPlan || detail?.status === "voice_not_found") && !signal.aborted) {
        shared = true;
        response = await synthesize(true);
      }
    }
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || !response.body || !pcmTypes.has(type)) {
      if (!response.bodyUsed) await response.body?.cancel();
      return reject([402, 429].includes(response.status) ? 429 : 502);
    }
    return new Response(response.body, { headers: {
      "Content-Type": "application/octet-stream", "Cache-Control": "no-store",
      "X-Nara-Sample-Rate": String(pcmRate), "X-Nara-Voice-Mode": shared ? "shared" : "library"
    } });
  } catch { return reject(503); }
}
