import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTask } from "node:timers/promises";
import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import voices from "../netlify/vibi-voices.json" with { type: "json" };
import { authorizeSpeech, streamSpeech } from "../netlify/speech.mjs";
import { vibiConfig } from "../netlify/vibi.mjs";
import { canStreamVoice } from "../src/voice-cast.js";
import { playStreamSpeech, prepareStreamSpeech } from "../src/stream-speech.js";

const config = vibiConfig({ NARA_VIBI_API_KEY: "sk_" + "t".repeat(24) });
const profile = catalog.entries[0];
const language = "id";
const text = "Bagaimana Anda memeriksa hasil pengujian?";
const ticket = authorizeSpeech(config, text, language, profile.id, "formal", "question");
const clip = Uint8Array.of(73, 68, 51, 9, 83);
const speechPost = speech => new Request("https://nara.example/api/speech", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ text, language, speech })
});

test("assigns distinct Indonesian and English Vibi voice IDs across the NARA cast", () => {
  assert.equal(vibiConfig({}), null);
  assert.equal(vibiConfig({ NARA_VIBI_API_KEY: "fake" }), null);
  const assigned = catalog.entries.flatMap(actor => ["id", "en"].map(locale => {
    assert.match(voices[actor.id][locale], /^[a-zA-Z0-9]{20}$/);
    return voices[actor.id][locale];
  }));
  assert.equal(new Set(assigned).size, 60);
  assert.equal(canStreamVoice({ profile, language, speech: ticket }), true);
});

test("authenticates Vibi task requests, then downloads the completed clip without the API key", async () => {
  assert.equal((await streamSpeech(speechPost({ ...ticket, provider: "vox" }), config, () => assert.fail())).status, 403);
  let count = 0;
  const response = await streamSpeech(speechPost(ticket), config, () => true, async (url, options) => {
    count++;
    const address = new URL(url);
    assert.equal(address.origin, "https://api.vibi.pro");
    if (count === 1) {
      assert.equal(address.pathname, "/v1/text-to-speech/" + voices[profile.id].id);
      assert.equal(options.headers["xi-api-key"], config.key);
      assert.deepEqual(JSON.parse(options.body), {
        text: "[curious] " + text, provider: "elevenlabs", model_id: "eleven_v4_turbo",
        language_code: language, voice_settings: { speed: .96 }
      });
      return Response.json({ id: "sample-task-1", status: "pending" }, { status: 202 });
    }
    if (count === 2) {
      assert.equal(address.pathname, "/v1/history/sample-task-1");
      assert.equal(options.headers["xi-api-key"], config.key);
      return Response.json({ status: "completed", result: { audio_url: "https://api.vibi.pro/audio/sample.mp3" } });
    }
    assert.equal(address.pathname, "/audio/sample.mp3");
    assert.equal(options.headers, undefined);
    return new Response(clip, { headers: { "Content-Type": "audio/mpeg" } });
  });
  assert.equal(count, 3);
  assert.equal(response.headers.get("Content-Type"), "audio/mpeg");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), clip);
});

test("rejects a Vibi audio URL outside the provider before fetching it", async () => {
  const response = await streamSpeech(speechPost(ticket), config, () => true, url => {
    const path = new URL(url).pathname;
    if (path.startsWith("/v1/text-to-speech/")) return Response.json({ id: "sample-task-2" }, { status: 202 });
    assert.match(path, /^\/v1\/history\//);
    return Response.json({ status: "completed", result: { audio_url: "https://example.net/audio/sample.mp3" } });
  });
  assert.equal(response.status, 502);
});

test("decodes and replays a prefetched Vibi MP3 without a second synthesis request", async t => {
  const line = { text, language, profile, speech: ticket };
  const requests = t.mock.method(globalThis, "fetch", async () =>
    new Response(clip, { headers: { "Content-Type": "audio/mpeg" } }));
  const decoded = [];
  const audio = {
    decodeAudioData(data) {
      decoded.push(new Uint8Array(data));
      return Promise.resolve({ length: 1 });
    },
    createBufferSource() {
      return { connect() {}, disconnect() {}, start() { nextTask().then(() => this.onended?.()); } };
    }
  };
  assert.equal(await prepareStreamSpeech(line), true);
  let started = 0;
  for (let play = 0; play < 2; play++) {
    assert.equal(await playStreamSpeech(line, audio, {}, new AbortController(), () => started++), true);
  }
  assert.equal(started, 2);
  assert.equal(requests.mock.callCount(), 1);
  assert.deepEqual(decoded, [clip, clip]);
});
