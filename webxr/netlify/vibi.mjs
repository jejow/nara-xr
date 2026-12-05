import { setTimeout as delay } from "node:timers/promises";
import voices from "./vibi-voices.json" with { type: "json" };

const endpoint = "https://api.vibi.pro";
const taskId = /^[a-zA-Z0-9_-]{8,100}$/;
const maximumClipBytes = 2 * 1024 * 1024;

export function vibiConfig(env = process.env) {
  const key = env.NARA_VIBI_API_KEY?.trim();
  return key && /^sk_[a-zA-Z0-9_-]{20,160}$/.test(key) ? { provider: "vibi", key } : null;
}

export async function synthesizeVibi(config, text, language, profile, style, kind, upstream, signal) {
  const reject = (status = 502) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  const voice = voices[profile.id]?.[language];
  if (!voice) return reject();
  const headers = { "xi-api-key": config.key, Accept: "application/json" };
  const opts = { redirect: "error", signal };
  const expression = kind === "question" ? "curious" : "thoughtful";
  const speed = style === "formal" || kind === "feedback" ? .96 : 1.02;
  const start = await upstream(endpoint + "/v1/text-to-speech/" + encodeURIComponent(voice), {
    ...opts,
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      text: "[" + expression + "] " + text,
      provider: "elevenlabs",
      model_id: "eleven_v4_turbo",
      language_code: language,
      voice_settings: { speed }
    })
  });
  if (start.status !== 202) {
    await start.body?.cancel();
    return reject([402, 429].includes(start.status) ? 429 : 502);
  }
  const job = await start.json();
  if (typeof job?.id !== "string" || !taskId.test(job.id)) return reject();

  for (;;) {
    await delay(650, undefined, { signal });
    const poll = await upstream(endpoint + "/v1/history/" + job.id, { ...opts, headers });
    if (!poll.ok) {
      await poll.body?.cancel();
      return reject([402, 429].includes(poll.status) ? 429 : 502);
    }
    const status = await poll.json();
    if (status.status === "pending" || status.status === "processing") continue;
    if (status.status !== "completed" || typeof status.result?.audio_url !== "string") return reject();
    const media = new URL(status.result.audio_url);
    if (media.origin !== endpoint || media.username || media.password || !media.pathname.startsWith("/audio/")) {
      return reject();
    }
    const clip = await upstream(media, opts);
    const type = clip.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (!clip.ok || !clip.body || !["audio/mpeg", "audio/mp3"].includes(type) ||
        Number(clip.headers.get("content-length")) > maximumClipBytes) {
      await clip.body?.cancel();
      return reject();
    }
    return new Response(clip.body, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  }
}
