import { getStore } from "@netlify/blobs";
import { handleTurn } from "../../src/api.js";
import { reserveDailyTurn } from "../quota.mjs";
import { readManagedKey } from "../managed.mjs";
import { authorizeSpeech, readVoiceConfig } from "../elevenlabs.mjs";

export const config = {
  path: "/api/turn",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default async function turn(request) {
  const isTurn = request.method === "POST";
  const [managedKey, voice] = await Promise.all([
    isTurn && !request.headers.get("X-Nara-Key") ? readManagedKey() : "",
    isTurn ? readVoiceConfig() : null
  ]);
  return handleTurn(request, fetch, {
    managedKey,
    speechGrant: (text, language, speaker) => authorizeSpeech(voice, text, language, speaker),
    reserveManaged: () => reserveDailyTurn(getStore({ name: "nara-shared-ai", consistency: "strong" }))
  });
}
