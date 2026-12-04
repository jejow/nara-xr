import { castReference } from "../src/voice-cast.js";
import { readManagedVoxSettings } from "./managed.mjs";

const productionOrigin = "https://nara-studio-webxr.netlify.app";
const voiceName = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value) ? value : undefined;

export function voxConfig(env = process.env) {
  const key = env.NARA_VOXCPM_API_KEY?.trim();
  if (!env.NARA_VOXCPM_URL || !key) return null;
  let base;
  try {
    base = new URL(env.NARA_VOXCPM_URL.trim());
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) return null;
  const path = base.pathname.replace(/\/+$/, "");
  if (!path.endsWith("/v1/audio/speech")) {
    base.pathname = path.endsWith("/v1") ? path + "/audio/speech" : path + "/v1/audio/speech";
  } else {
    base.pathname = path;
  }
  let referenceOrigin = productionOrigin;
  try {
    const site = new URL(env.URL);
    if (site.protocol === "https:" && !site.username && !site.password) referenceOrigin = site.origin;
  } catch { /* The published site is the default source of the cast recordings. */ }
  const voices = new Map();
  try {
    const configured = JSON.parse(env.NARA_VOXCPM_VOICES || "{}");
    for (const [avatar, override] of Object.entries(configured)) {
      const shared = voiceName(override);
      const id = shared || voiceName(override?.id);
      const en = shared || voiceName(override?.en);
      if (id || en) voices.set(avatar, { id, en });
    }
  } catch { /* The built-in reference remains available for every avatar. */ }
  return { key, url: base.href, model: env.NARA_VOXCPM_MODEL?.trim() || "openbmb/VoxCPM2", referenceOrigin, voices };
}

export async function readVoxConfig() {
  const configured = voxConfig();
  if (configured) return configured;
  try {
    const { url, token } = JSON.parse(await readManagedVoxSettings());
    if (typeof url !== "string" || typeof token !== "string") return null;
    return voxConfig({ ...process.env, NARA_VOXCPM_URL: url, NARA_VOXCPM_API_KEY: token });
  } catch { return null; }
}

const deliveries = {
  formal: {
    question: "Composed and curious in an academic presentation. Use a measured pace, crisp articulation, and a restrained questioning inflection.",
    followup: "Thoughtful and focused. Pause briefly after the opening phrase, then give precise, measured emphasis to the main point.",
    feedback: "Warm, sincere, and composed. Maintain an even pace. Give the suggestion a gentle emphasis, like constructive feedback in class."
  },
  casual: {
    question: "Friendly and genuinely curious among classmates. Use an easy conversational pace, a short natural pause, and a lively but gentle questioning lift.",
    followup: "Interested and briefly reflective. Allow a short pause after the opening phrase, then give the key words a slightly brighter inflection.",
    feedback: "Encouraging and relaxed, with a slight smile in the voice. Slow down a little for the suggestion and end gently."
  }
};

export function voxDirection(language, style, kind) {
  const pronunciation = language === "id" ? "Speak natural Indonesian. " : "Speak natural, clearly articulated English. ";
  return pronunciation + deliveries[style][kind] + " Dry, close recording.";
}

export function voxSpeechRequest(config, text, language, profile, style, kind = "question") {
  const voice = config.voices.get(profile.id)?.[language];
  const refAudio = !voice && castReference(profile, language);
  if (!voice && !refAudio) throw new Error("Missing voice identity");
  const direction = voxDirection(language, style, kind);
  return {
    url: config.url,
    headers: { Authorization: "Bearer " + config.key },
    payload: {
      model: config.model, voice: voice || "default",
      ...(refAudio && { ref_audio: new URL(refAudio, config.referenceOrigin).href }),
      // VoxCPM2 uses the parenthesized input prefix for voice and delivery control.
      input: "(" + direction + ")" + text, stream: true, stream_format: "audio", response_format: "pcm"
    }
  };
}
