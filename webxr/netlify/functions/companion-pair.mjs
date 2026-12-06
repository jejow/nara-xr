import { getStore } from "@netlify/blobs";
import { handleCompanion } from "../companion.mjs";

export const config = {
  path: "/api/companion/pair",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 24 }
};

export default request => handleCompanion(request, getStore({ name: "nara-companion", consistency: "strong" }));
