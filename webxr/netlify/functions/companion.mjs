import { getStore } from "@netlify/blobs";
import { handleCompanion } from "../companion.mjs";

export const config = {
  path: "/api/companion",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 600 }
};

export default request => handleCompanion(request, getStore({ name: "nara-companion", consistency: "strong" }));
