const endpoint = "https://api.elevenlabs.io/v1/text-to-speech/";
const voicesByGender = {
  female: [
    "EXAVITQu4vr4xnSDxMaL", // Sarah
    "cgSgspJ2msm6clMCkdW9", // Jessica
    "Xb7hH8MSUJpSbSDYk0k2", // Alice
    "XrExE9yKIg1WjnnlVkGX"  // Matilda
  ],
  male: [
    "TX3LPaxmHKxFdv7VOQHJ", // Liam
    "JBFqnCBsd6RMkjVDRZzb", // George
    "IKne3meq5aSn9XLyUdCD", // Charlie
    "iP95p4xoKVk53GoZ742B"  // Chris
  ]
};

export function elevenLabsConfig(value) {
  const key = value?.trim();
  return key ? { provider: "eleven", key } : null;
}

export function elevenLabsRequest(config, text, language, profile, style, kind) {
  const voices = voicesByGender[profile.gender];
  // Catalog portraits alternate gender. Advance through the same pool once per pair of portraits.
  const slot = Math.floor(profile.portrait / 2);
  const voice = voices[(slot + (language === "en" ? 2 : 0)) % voices.length];
  const expression = style === "formal" || kind === "feedback" ? "thoughtful" : "curious";
  return {
    url: endpoint + voice + "/stream?output_format=pcm_24000",
    headers: { "xi-api-key": config.key },
    payload: { model_id: "eleven_v4_turbo", language_code: language, text: "[" + expression + "] " + text }
  };
}
