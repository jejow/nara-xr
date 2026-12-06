const characterId = /^[a-zA-Z0-9_-]+$/;

export function canStreamVoice(line) {
  const id = line?.profile?.id;
  return typeof id === "string" && characterId.test(id) && ["id", "en"].includes(line.language) &&
    line.speech?.provider === "vibi" && line.speech.voice === id;
}
