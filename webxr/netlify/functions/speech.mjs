import { getStore } from "@netlify/blobs";
import { streamSpeech } from "../speech.mjs";
import { readVoxConfig } from "../voxcpm.mjs";
import { reserveDailyTurn } from "../quota.mjs";

export const config = {
  path: "/api/speech",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default async function speech(request) {
  return streamSpeech(request, await readVoxConfig(), () =>
    reserveDailyTurn(getStore({ name: "nara-shared-speech", consistency: "strong" })));
}
