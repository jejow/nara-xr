import cast from "./elevenlabs-cast.json" with { type: "json" };

const endpoint = "https://api.elevenlabs.io/v1/text-to-speech/";
const defaultVoices = {
  Alice: "Xb7hH8MSUJpSbSDYk0k2",
  Charlie: "IKne3meq5aSn9XLyUdCD",
  Chris: "iP95p4xoKVk53GoZ742B",
  George: "JBFqnCBsd6RMkjVDRZzb",
  Jessica: "cgSgspJ2msm6clMCkdW9",
  Laura: "FGY2WhTYpPnrIDTdsKH5",
  Liam: "TX3LPaxmHKxFdv7VOQHJ",
  Matilda: "XrExE9yKIg1WjnnlVkGX",
  Sarah: "EXAVITQu4vr4xnSDxMaL",
  Will: "bIHbv24MWmeRgasZH58o"
};

export function elevenLabsConfig(value) {
  const key = value?.trim();
  return key ? { provider: "eleven", key } : null;
}

export function elevenLabsRequest(config, text, language, profile, style, kind, shared = false) {
  const character = cast[profile.id];
  const voice = character[language];
  const delivery = [character.delivery];
  if (shared && language === "id") delivery.push("natural Indonesian pronunciation");
  if (kind === "feedback") delivery.push("gentle, constructive feedback");
  else if (style === "formal") delivery.push("measured and respectful");
  else delivery.push("casual classroom conversation");
  return {
    url: endpoint + (shared ? defaultVoices[voice.shared] : voice.voiceId) + "/stream?output_format=pcm_24000",
    headers: { "xi-api-key": config.key },
    payload: {
      model_id: "eleven_v4_turbo", language_code: language, text: "[" + delivery.join(", ") + "] " + text,
      voice_settings: { stability: character.stability, similarity_boost: .76 }
    }
  };
}
