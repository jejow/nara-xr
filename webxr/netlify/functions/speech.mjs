import { getStore } from "@netlify/blobs";
import { readVoiceConfig, streamSpeech } from "../elevenlabs.mjs";
import { reserveDailyTurn } from "../quota.mjs";

export const config = {
  path: "/api/speech",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default async function speech(request) {
  const voice = request.method === "POST" ? await readVoiceConfig() : null;
  return streamSpeech(request, voice, () =>
    reserveDailyTurn(getStore({ name: "nara-shared-speech", consistency: "strong" })));
}
