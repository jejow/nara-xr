const characterId = /^[a-zA-Z0-9_-]+$/;

export function voiceIdentity(profile, language) {
  if (typeof profile?.id !== "string" || !characterId.test(profile.id) || !["id", "en"].includes(language)) return undefined;
  return profile.id + ":" + language;
}

export function castReference(profile, language) {
  if (!voiceIdentity(profile, language)) return undefined;
  return "/media/voices/" + profile.id + "/feedback_" + language + ".ogg";
}

export function castOpening(profile, language) {
  if (!voiceIdentity(profile, language)) return undefined;
  return "/media/voices/" + profile.id + "/opening_" + language + ".mp3";
}

export function canStreamVoice(line) {
  return Boolean(voiceIdentity(line?.profile, line?.language)) &&
    ["eleven", "vox", "vibi"].includes(line.speech?.provider) && line.speech.voice === line.profile.id;
}
