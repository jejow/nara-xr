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
  let voices = new Map();
  try {
    const configured = JSON.parse(env.NARA_VOXCPM_VOICES || "{}");
    voices = new Map(Object.entries(configured).filter(([, name]) =>
      typeof name === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(name)));
  } catch { /* Voice design is available without named voices. */ }
  return { key, url: base.href, model: env.NARA_VOXCPM_MODEL?.trim() || "openbmb/VoxCPM2", voices };
}

const voiceTextures = ["warm", "clear", "light", "soft but articulate", "resonant"];
const voicePitches = ["middle pitch", "slightly higher pitch", "slightly lower pitch"];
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

export function voxDirection(language, profile, style, kind, hasReference) {
  const slot = Math.floor(profile.portrait / 2);
  const texture = voiceTextures[slot % voiceTextures.length];
  const pitch = voicePitches[Math.floor(slot / voiceTextures.length) % voicePitches.length];
  const identity = hasReference ? "" : "Young adult " + (profile.gender === "female" ? "woman" : "man") + ", " + texture + ", " + pitch + ". ";
  const pronunciation = language === "id" ? "Speak natural Indonesian. " : "Speak natural, clearly articulated English. ";
  return identity + pronunciation + deliveries[style][kind] + " Dry, close recording.";
}

export function voxSpeechRequest(config, text, language, profile, style, kind = "question") {
  const voice = config.voices.get(profile.id);
  const direction = voxDirection(language, profile, style, kind, Boolean(voice));
  return {
    url: config.url,
    headers: { Authorization: "Bearer " + config.key },
    payload: {
      model: config.model, voice: voice || "default",
      // VoxCPM2 uses the parenthesized input prefix for voice and delivery control.
      input: "(" + direction + ")" + text, stream: true, stream_format: "audio", response_format: "pcm"
    }
  };
}
