import assert from "node:assert/strict";
import test from "node:test";
import { handleTurn, turnAvailability } from "../src/api.js";
import { voiceConfig } from "../netlify/elevenlabs.mjs";
import { authorizeSpeech as grant, streamSpeech as stream } from "../netlify/speech.mjs";

const authorizeSpeech = (eleven, ...args) => grant({ eleven }, ...args);
const streamSpeech = (request, eleven, ...args) => stream(request, { eleven }, ...args);

const config = voiceConfig({
  ELEVENLABS_API_KEY: "unit-test",
  ELEVENLABS_VOICE_IDS: " voiceA, voiceB ",
  ELEVENLABS_INDONESIAN_VOICES: JSON.stringify({ female: ["nadia", "maya"], male: ["raka"], avatars: { Male_Adult_02: "custom" } })
});
const text = "Apa kesimpulan presentasimu?";
const language = "id";
const reserve = async () => true;

function post(path, body, headers = {}) {
  return new Request("https://nara.example" + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
  });
}

test("missing voice configuration preserves text-only replies", async () => {
  for (const env of [{}, { ELEVENLABS_API_KEY: "test" }, { ELEVENLABS_API_KEY: "test", ELEVENLABS_VOICE_IDS: "a/b" }]) {
    assert.equal(voiceConfig(env), null);
  }
  assert.equal(authorizeSpeech(null, text, language), undefined);
  assert.deepEqual(await turnAvailability().json(), { managed: false, elevenLabs: false, elevenLabsLanguages: [] });
  assert.equal((await streamSpeech(post("/api/speech", {}), null, reserve)).status, 503);
});

test("assigns Indonesian voices by avatar and accepts portrait numbers from older clients", async () => {
  const assigned = speaker => authorizeSpeech(config, text, "id", speaker)?.voice;
  assert.equal(assigned("Female_Adult_01"), "nadia");
  assert.equal(assigned("Female_Adult_02"), "maya");
  assert.equal(assigned("Female_Adult_03"), "nadia");
  assert.equal(assigned("Male_Adult_01"), "raka");
  assert.equal(assigned("Male_Adult_02"), "custom");
  assert.equal(assigned(3), "custom");
  assert.equal(assigned("unknown"), undefined);
  assert.equal(authorizeSpeech(config, "What is your conclusion?", "en", "Male_Adult_02").voice, "voiceB");
  const availability = await turnAvailability(undefined, [...config.languages.keys()]).json();
  assert.deepEqual(availability.elevenLabsLanguages, ["en", "id"]);
});

test("Indonesian uses local speech until its own voice IDs are configured", () => {
  for (const indonesia of [undefined, "{}", '{"female":["bad/id"]}', '{"avatars":{"Female_Adult_01":["invalid"]}}']) {
    const english = voiceConfig({
      ELEVENLABS_API_KEY: "unit-test", ELEVENLABS_VOICE_IDS: "voiceA,voiceB", ELEVENLABS_INDONESIAN_VOICES: indonesia
    });
    assert.equal(authorizeSpeech(english, text, "id", "Female_Adult_01"), undefined);
    assert.equal(authorizeSpeech(english, "What is your conclusion?", "en", "Female_Adult_01").voice, "voiceA");
  }
});

test("a generated turn authorizes its speaker and streams the first bytes before completion", async () => {
  const completion = () => Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
  const turn = await handleTurn(post("/api/turn", { kind: "question", language, speaker: "Male_Adult_02" }), completion, {
    managedKey: "sk-" + "t".repeat(15),
    speechGrant: (...args) => authorizeSpeech(config, ...args)
  });
  const line = await turn.json();
  assert.equal(line.text, text);
  assert.equal(line.speech.voice, "custom");
  assert.ok(!JSON.stringify(line).includes(config.key));
  let controller;
  const response = await streamSpeech(post("/api/speech", { ...line, language }), config, reserve, (url, options) => {
    assert.equal(new URL(url).pathname, "/v1/text-to-speech/custom/stream");
    assert.equal(new URL(url).searchParams.get("output_format"), "pcm_24000");
    assert.deepEqual(JSON.parse(options.body), {
      model_id: "eleven_flash_v2_5", language_code: "id", text,
      voice_settings: { stability: .48, similarity_boost: .74, speed: .98, use_speaker_boost: false }
    });
    assert.equal(options.headers["xi-api-key"], config.key);
    return new Response(new ReadableStream({ start(stream) { controller = stream; } }));
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/octet-stream");
  const reader = response.body.getReader();
  controller.enqueue(Uint8Array.of(1, 2, 3));
  assert.deepEqual((await reader.read()).value, Uint8Array.of(1, 2, 3));
  controller.enqueue(Uint8Array.of(4));
  controller.close();
  assert.deepEqual((await reader.read()).value, Uint8Array.of(4));
  assert.ok((await reader.read()).done);
});

test("invalid requests cannot spend the shared quota", async () => {
  const speech = authorizeSpeech(config, text, language);
  const body = { text, language, speech };
  let reservations = 0;
  for (const [request, status] of [
    [post("/api/speech", { ...body, text: "different" }), 403],
    [post("/api/speech", { ...body, language: "en" }), 403],
    [post("/api/speech", { ...body, speech: { ...speech, voice: "voiceB" } }), 403],
    [post("/api/speech", { ...body, speech: { ...speech, voice: "maya" } }), 403],
    [post("/api/speech", { ...body, speech: { ...speech, expires: Date.now() - 1 } }), 403],
    [post("/api/speech", { ...body, speech: { ...speech, proof: [speech.proof] } }), 403],
    [post("/api/speech", body, { Origin: "https://other.example" }), 403],
    [post("/api/speech", body, { "Content-Type": "text/plain" }), 415],
    [post("/api/speech", { ...body, extra: "a".repeat(8200) }), 413]
  ]) {
    const response = await streamSpeech(request, config, () => { reservations++; return false; });
    assert.equal(response.status, status);
  }
  assert.equal(reservations, 0);
});

test("quota and provider failures leave the local voice available", async () => {
  const body = { text, language, speech: authorizeSpeech(config, text, language) };
  const request = () => post("/api/speech", body);
  assert.equal((await streamSpeech(request(), config, () => false)).status, 429);
  for (const [upstream, expected] of [[429, 429], [401, 502], [500, 502]]) {
    const response = await streamSpeech(request(), config, reserve, () => new Response("private detail", { status: upstream }));
    assert.equal(response.status, expected);
    assert.equal(await response.text(), "");
  }
});
