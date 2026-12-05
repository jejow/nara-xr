import { turnAvailability } from "../../src/api.js";
import { readManagedKey } from "../managed.mjs";
import { readSpeechConfig } from "../speech.mjs";

export const config = { path: "/api/availability", method: "GET" };

export default async function availability() {
  const [key, speech] = await Promise.all([readManagedKey(), readSpeechConfig()]);
  const vibi = speech?.provider === "vibi";
  return turnAvailability(key, Boolean(speech) && !vibi, vibi);
}
