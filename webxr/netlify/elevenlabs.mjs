import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import { readElevenLabsKey } from "./managed.mjs";

const voiceId = /^[a-zA-Z0-9_-]{1,100}$/;
const validVoiceId = id => typeof id === "string" && voiceId.test(id);
const avatarIds = new Set(catalog.entries.map(profile => profile.id));

function indonesianVoices(raw) {
  if (!raw) return new Map();
  try {
    const { female = [], male = [], avatars = {} } = JSON.parse(raw);
    if (![female, male].every(pool => Array.isArray(pool) && pool.every(validVoiceId))) return new Map();
    if (!avatars || typeof avatars !== "object" || Array.isArray(avatars)) return new Map();
    const overrides = new Map(Object.entries(avatars));
    if ([...overrides].some(([id, voice]) => !avatarIds.has(id) || !validVoiceId(voice))) return new Map();
    const assigned = new Map();
    for (const profile of catalog.entries) {
      const pool = profile.gender === "female" ? female : male;
      // Portraits are stable and alternate female/male in the avatar catalog.
      const slot = Math.floor(profile.portrait / 2);
      const poolVoice = pool.length ? pool[slot % pool.length] : undefined;
      const voice = overrides.get(profile.id) ?? poolVoice;
      if (voice) assigned.set(profile.id, voice);
    }
    return assigned;
  } catch {
    return new Map();
  }
}

export function voiceConfig(env = process.env) {
  const key = env.ELEVENLABS_API_KEY?.trim();
  if (!key) return null;
  const english = (env.ELEVENLABS_VOICE_IDS || "").split(",").map(id => id.trim()).filter(Boolean);
  const indonesian = indonesianVoices(env.ELEVENLABS_INDONESIAN_VOICES);
  const languages = new Map();
  if (english.length && english.every(validVoiceId)) {
    languages.set("en", { voiceIds: new Set(english), select: profile => english[profile.portrait % english.length] });
  }
  if (indonesian.size) {
    languages.set("id", { voiceIds: new Set(indonesian.values()), select: profile => indonesian.get(profile.id) });
  }
  return languages.size ? { key, languages } : null;
}

export async function readVoiceConfig() {
  const { ELEVENLABS_VOICE_IDS, ELEVENLABS_INDONESIAN_VOICES } = process.env;
  if (!ELEVENLABS_VOICE_IDS && !ELEVENLABS_INDONESIAN_VOICES) return null;
  return voiceConfig({ ELEVENLABS_API_KEY: await readElevenLabsKey(), ELEVENLABS_VOICE_IDS, ELEVENLABS_INDONESIAN_VOICES });
}

export function elevenSpeechRequest(config, text, language, voice) {
  return {
    url: "https://api.elevenlabs.io/v1/text-to-speech/" + voice + "/stream?output_format=pcm_24000",
    headers: { "xi-api-key": config.key },
    payload: {
      model_id: "eleven_flash_v2_5", language_code: language, text,
      voice_settings: { stability: .48, similarity_boost: .74, speed: .98, use_speaker_boost: false }
    }
  };
}
