import { turnAvailability } from "../../src/api.js";
import { readManagedKey } from "../managed.mjs";
import { readVoxConfig } from "../voxcpm.mjs";

export const config = { path: "/api/availability", method: "GET" };

export default async function availability() {
  const [key, vox] = await Promise.all([readManagedKey(), readVoxConfig()]);
  return turnAvailability(key, Boolean(vox));
}
