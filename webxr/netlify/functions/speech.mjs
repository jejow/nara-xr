import { getStore } from "@netlify/blobs";
import { readSpeechConfig, streamSpeech } from "../speech.mjs";
import { reserveDailyTurn } from "../quota.mjs";

export const config = {
  path: "/api/speech",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default async function speech(request) {
  const voice = await readSpeechConfig();
  const trial = voice?.provider === "vibi";
  return streamSpeech(request, voice, () => reserveDailyTurn(
    getStore({ name: trial ? "nara-vibi-trial" : "nara-shared-speech", consistency: "strong" }),
    trial ? { limit: 6 } : undefined
  ));
}
