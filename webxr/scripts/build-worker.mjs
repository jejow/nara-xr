import { mkdir, readFile, writeFile } from "node:fs/promises";

const out = new URL("../dist/server/", import.meta.url);
await mkdir(out, { recursive: true });
const handler = await readFile(new URL("../src/api.js", import.meta.url), "utf8");
await writeFile(new URL("index.js", out), handler + `
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const managedKey = env.NARA_AISUBS_API_KEY?.trim();
    if (path === "/api/turn") return handleTurn(request, fetch, { managedKey });
    if (path === "/api/availability" && request.method === "GET") return turnAvailability(managedKey);
    return env.ASSETS.fetch(request);
  }
};
`);
