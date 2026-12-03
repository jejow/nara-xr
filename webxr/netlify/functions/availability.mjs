import { turnAvailability } from "../../src/api.js";
import { readManagedKey } from "../managed.mjs";
import { readVoiceConfig } from "../elevenlabs.mjs";

export const config = { path: "/api/availability", method: "GET" };

export default async function availability() {
  const [managedKey, voice] = await Promise.all([readManagedKey(), readVoiceConfig()]);
  return turnAvailability(managedKey, voice ? [...voice.languages.keys()] : []);
}
