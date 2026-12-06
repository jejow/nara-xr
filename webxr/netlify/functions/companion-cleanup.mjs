import { getStore } from "@netlify/blobs";
import { cleanCompanion } from "../companion.mjs";

export const config = { schedule: "@hourly" };

export default async () => {
  await cleanCompanion(getStore({ name: "nara-companion", consistency: "strong" }));
  return new Response(null, { status: 204 });
};
