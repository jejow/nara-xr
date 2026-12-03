import { getStore } from "@netlify/blobs";
import { streamSpeech, voiceConfig } from "../elevenlabs.mjs";
import { reserveDailyTurn } from "../quota.mjs";

export const config = {
  path: "/api/speech",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default function speech(request) {
  return streamSpeech(request, voiceConfig(), () =>
    reserveDailyTurn(getStore({ name: "nara-shared-speech", consistency: "strong" })));
}
