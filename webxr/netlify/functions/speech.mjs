import { getStore } from "@netlify/blobs";
import { readSpeechConfig, streamSpeech } from "../speech.mjs";
import { reserveDailyTurn } from "../quota.mjs";

export const config = {
  path: "/api/speech",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default async function speech(request) {
  const services = request.method === "POST" ? await readSpeechConfig() : null;
  return streamSpeech(request, services, () =>
    reserveDailyTurn(getStore({ name: "nara-shared-speech", consistency: "strong" })));
}
