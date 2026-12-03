import { turnAvailability } from "../../src/api.js";
import { readManagedKey } from "../managed.mjs";
import { voxConfig } from "../voxcpm.mjs";

export const config = { path: "/api/availability", method: "GET" };

export default async function availability() {
  return turnAvailability(await readManagedKey(), [], Boolean(voxConfig()));
}
