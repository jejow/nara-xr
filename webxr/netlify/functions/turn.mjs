import { getStore } from "@netlify/blobs";
import { handleTurn } from "../../src/api.js";
import { reserveDailyTurn } from "../quota.mjs";
import { readManagedKey } from "../managed.mjs";
import { authorizeSpeech, readSpeechConfig } from "../speech.mjs";

export const config = {
  path: "/api/turn",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 30 }
};

export default async function turn(request) {
  const [managedKey, speech] = request.method === "POST"
    ? await Promise.all([readManagedKey(), readSpeechConfig()]) : ["", null];
  return handleTurn(request, fetch, {
    managedKey,
    speechGrant: (...args) => authorizeSpeech(speech, ...args),
    reserveManaged: () => reserveDailyTurn(getStore({ name: "nara-shared-ai", consistency: "strong" }))
  });
}
