import { turnAvailability } from "../../src/api.js";
import { readManagedKey } from "../managed.mjs";
import { readSpeechConfig } from "../speech.mjs";

export const config = { path: "/api/availability", method: "GET" };

export default async function availability() {
  const [managedKey, { vox, eleven }] = await Promise.all([readManagedKey(), readSpeechConfig()]);
  return turnAvailability(managedKey, eleven ? [...eleven.languages.keys()] : [], Boolean(vox));
}
