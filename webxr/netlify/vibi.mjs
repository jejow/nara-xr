import { setTimeout as delay } from "node:timers/promises";
import cast from "./elevenlabs-cast.json" with { type: "json" };

const endpoint = "https://api.vibi.pro";
const maximumClipBytes = 2 * 1024 * 1024;
const taskId = /^[a-zA-Z0-9_-]{8,100}$/;

const reject = status => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export function vibiConfig(value) {
  const key = value?.trim();
  return key && /^sk_[A-Za-z0-9_-]{20,160}$/.test(key) ? { provider: "vibi", key } : null;
}

export function vibiRequest(text, language, profile, style, kind) {
  const character = cast[profile.id];
  const delivery = kind === "feedback" ? "gentle, constructive feedback" :
    style === "formal" ? "measured and respectful" : "casual classroom conversation";
  return {
    url: endpoint + "/v1/text-to-speech/" + character[language].voiceId,
    payload: {
      provider: "elevenlabs",
      model_id: "eleven_v4_turbo",
      language_code: language,
      text: "[" + character.delivery + ", " + delivery + "] " + text,
      voice_settings: {
        stability: character.stability,
        similarity_boost: .76,
        speed: kind === "feedback" || style === "formal" ? .97 : 1.02
      }
    }
  };
}

async function rejectUpstream(response) {
  await response.body?.cancel();
  return reject([402, 429].includes(response.status) ? 429 : 502);
}

export async function synthesizeVibi(config, text, language, profile, style, kind, upstream, signal) {
  const { url, payload } = vibiRequest(text, language, profile, style, kind);
  const headers = { "xi-api-key": config.key, Accept: "application/json" };
  const options = { signal, redirect: "error" };
  const start = await upstream(url, {
    ...options, method: "POST",
    headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  if (start.status !== 202) return rejectUpstream(start);
  const job = await start.json();
  if (typeof job?.id !== "string" || !taskId.test(job.id)) return reject(502);

  for (;;) {
    await delay(650, undefined, { signal });
    const poll = await upstream(endpoint + "/v1/history/" + job.id, { ...options, headers });
    if (!poll.ok) return rejectUpstream(poll);
    const status = await poll.json();
    if (status.status === "pending" || status.status === "processing") continue;
    if (status.status !== "completed" || typeof status.result?.audio_url !== "string") return reject(502);
    const media = new URL(status.result.audio_url, endpoint);
    if (media.origin !== endpoint || media.username || media.password || !media.pathname.startsWith("/audio/")) return reject(502);

    const clip = await upstream(media, options);
    const type = clip.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    if (!clip.ok || !clip.body || !["audio/mpeg", "audio/mp3"].includes(type) ||
        Number(clip.headers.get("Content-Length")) > maximumClipBytes) return rejectUpstream(clip);
    return new Response(clip.body, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  }
}
