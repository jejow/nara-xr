const characterId = /^[a-zA-Z0-9_-]+$/;
const clipName = /^[a-z0-9_]+$/;

export function voiceIdentity(profile, language) {
  if (typeof profile?.id !== "string" || !characterId.test(profile.id) || !["id", "en"].includes(language)) return undefined;
  return profile.id + ":" + language;
}

export function castClip(profile, language, key) {
  if (!voiceIdentity(profile, language) || typeof key !== "string" || !clipName.test(key)) return undefined;
  return "/media/voices/" + profile.id + "/" + key + "_" + language + ".ogg";
}

export function castReference(profile, language) {
  return castClip(profile, language, "feedback");
}

export function castRecording(line) {
  const path = castClip(line.profile, line.language, line.voice);
  if (!path) return undefined;
  if (/^(formal_)?(question_[12]|feedback)$/.test(line.voice)) {
    return { path: path.replace("/media/voices/", "/media/voxcpm2/"), source: "voxRecorded" };
  }
  return { path, source: "recorded" };
}

export function canStreamVoice(line, allowCloud) {
  return allowCloud && Boolean(voiceIdentity(line.profile, line.language)) &&
    line.speech?.provider === "vox" && line.speech.voice === line.profile.id;
}
