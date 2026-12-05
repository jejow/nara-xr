import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { defineConfig } from "vite";
import { handleTurn, turnAvailability } from "./src/api.js";
import { authorizeSpeech, streamSpeech } from "./netlify/speech.mjs";
import { vibiConfig } from "./netlify/vibi.mjs";
import { voxConfig } from "./netlify/voxcpm.mjs";

async function api(req, res, next) {
  const path = req.url?.split("?")[0];
  if (!["/api/turn", "/api/availability", "/api/speech"].includes(path)) return next();
  const managedKey = process.env.NARA_AISUBS_API_KEY?.trim();
  const voice = vibiConfig() || voxConfig();
  const vibi = voice?.provider === "vibi";
  if (path === "/api/availability" && req.method === "GET") {
    const output = turnAvailability(managedKey, Boolean(voice) && !vibi, vibi);
    res.writeHead(output.status, Object.fromEntries(output.headers));
    res.end(await output.text());
    return;
  }
  if (path === "/api/availability") return next();
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  const location = (req.socket.encrypted ? "https://" : "http://") + req.headers.host + req.url;
  const options = { method: req.method, headers: req.headers, signal: controller.signal };
  if (req.method !== "GET" && req.method !== "HEAD") {
    options.body = Readable.toWeb(req);
    options.duplex = "half";
  }
  try {
    const request = new Request(location, options);
    const output = path === "/api/speech" ? await streamSpeech(request, voice, () => true) :
      await handleTurn(request, fetch, { managedKey, speechGrant: (...args) => authorizeSpeech(voice, ...args) });
    res.writeHead(output.status, Object.fromEntries(output.headers));
    if (output.body) await pipeline(Readable.fromWeb(output.body), res);
    else res.end();
  } catch {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end('{"error":"provider"}');
  }
}

export default defineConfig({
  worker: { format: "es" },
  build: { outDir: "dist/client", chunkSizeWarningLimit: 620 },
  plugins: [{
    name: "nara-turn",
    configureServer(server) { server.middlewares.use(api); },
    configurePreviewServer(server) { server.middlewares.use(api); }
  }]
});
