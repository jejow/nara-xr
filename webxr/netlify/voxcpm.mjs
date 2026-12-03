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
  formal: "polite, measured delivery during an academic presentation, precise phrasing and clear emphasis",
  casual: "relaxed and respectful student conversation in a classroom, natural inflection and short conversational pauses"
};

export function voxSpeechRequest(config, text, language, profile, style) {
  const voice = config.voices.get(profile.id);
  const slot = Math.floor(profile.portrait / 2);
  const texture = voiceTextures[slot % voiceTextures.length];
  const pitch = voicePitches[Math.floor(slot / voiceTextures.length) % voicePitches.length];
  const speaker = voice ? "" : "Young adult " + (profile.gender === "female" ? "woman" : "man") + ", " + texture + ", " + pitch + ". ";
  const pronunciation = language === "id" ? "Speak natural Indonesian. " : "Speak clear English. ";
  const direction = speaker + pronunciation + deliveries[style] + ". Dry, close recording.";
  return {
    url: config.url,
    headers: { Authorization: "Bearer " + config.key },
    payload: {
      model: config.model, voice: voice || "default",
      // VoxCPM2 takes voice design and style guidance in a prefix to input.
      input: "(" + direction + ")" + text, stream: true, stream_format: "audio", response_format: "pcm"
    }
  };
}
