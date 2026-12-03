import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setImmediate as nextTask } from "node:timers/promises";
import test from "node:test";
import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import { buildTurn, handleTurn, turnAvailability } from "../src/api.js";
import { PracticeSession } from "../src/session.js";
import { playStreamSpeech, prepareStreamSpeech } from "../src/stream-speech.js";
import { canStreamVoice, castReference, voiceIdentity } from "../src/voice-cast.js";
import { streamSpeech, authorizeSpeech } from "../netlify/speech.mjs";
import { voxConfig, voxDirection, voxSpeechRequest } from "../netlify/voxcpm.mjs";

const language = "id";
const text = "Indikator apa yang akan kelompok Anda gunakan?";
const speaker = { id: "Female_Adult_01", gender: "female", portrait: 0, label: "Nadia" };
const vox = voxConfig({
  NARA_VOXCPM_URL: "https://voice.example/v1/",
  NARA_VOXCPM_API_KEY: "test-token",
  NARA_VOXCPM_VOICES: '{"Female_Adult_01":{"id":"nadia-id","en":"nadia-en"},"Male_Adult_01":"invalid/name"}',
  URL: "https://nara.example/"
});
const post = (route, value) => new Request("https://nara.example" + route, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value)
});

test("uses the selected register for every generated turn and validates invalid settings", () => {
  for (const kind of ["question", "followup", "feedback"]) {
    const formal = buildTurn({ kind, language, speechStyle: "formal", slides: "Actual slide text" });
    const casual = buildTurn({ kind, language, speechStyle: "casual", slides: "Actual slide text" });
    assert.match(formal.messages[0].content, /"saya".*"Anda"/);
    assert.match(casual.messages[0].content, /classmates while the lecturer is present/);
    assert.equal(formal.messages[1].content, casual.messages[1].content);
    const unknown = buildTurn({ kind, language, speechStyle: "custom injected style", slides: "Actual slide text" });
    assert.deepEqual(unknown, casual);
  }
});

test("each avatar keeps a distinct reference in each language across speaking styles", async () => {
  const defaultVoices = { ...vox, voices: new Map() };
  const identities = new Set();
  const referenceHashes = new Set();
  for (const language of ["id", "en"]) {
    for (const profile of catalog.entries) {
      const identity = voiceIdentity(profile, language);
      assert.ok(identity);
      identities.add(identity);
      const path = castReference(profile, language);
      const reference = await readFile(new URL("../public" + path, import.meta.url));
      assert.equal(reference.toString("ascii", 0, 4), "OggS");
      referenceHashes.add(createHash("sha256").update(reference).digest("hex"));
      for (const speechStyle of ["formal", "casual"]) {
        const { payload } = voxSpeechRequest(defaultVoices, text, language, { ...profile, seat: 19 }, speechStyle);
        assert.equal(payload.ref_audio, defaultVoices.referenceOrigin + path);
      }
    }
  }
  assert.equal(identities.size, 60);
  assert.equal(referenceHashes.size, 60);
});

test("changes delivery by dialogue role while preserving the per-language voice binding", () => {
  const directions = ["question", "followup", "feedback"].map(kind => voxDirection("en", "casual", kind));
  for (const direction of directions) {
    assert.match(direction, /Speak natural, clearly articulated English/);
    assert.doesNotMatch(direction, /Young adult.*pitch/);
  }
  assert.match(directions[0], /curious.*questioning/);
  assert.match(directions[1], /reflective.*pause/);
  assert.match(directions[2], /Encouraging.*Slow down/);
  assert.match(voxDirection("id", "formal", "feedback"), /Indonesian.*composed/);
  const npc = catalog.entries.find(profile => profile.id === "Male_Adult_02");
  const keys = new Map();
  for (const lang of ["id", "en"]) {
    for (const style of ["casual", "formal"]) {
      const { payload } = voxSpeechRequest(vox, text, lang, npc, style, "feedback");
      assert.equal(payload.voice, "default");
      assert.equal(payload.ref_audio, "https://nara.example/media/voices/Male_Adult_02/feedback_" + lang + ".ogg");
      keys.set(lang, payload.ref_audio);
    }
    const { payload } = voxSpeechRequest(vox, text, lang, speaker, "formal", "question");
    assert.equal(payload.voice, "nadia-" + lang);
    assert.equal(payload.ref_audio, undefined);
  }
  assert.notEqual(keys.get("id"), keys.get("en"));
  assert.equal(canStreamVoice({ profile: npc, language, speech: { provider: "vox", voice: speaker.id } }), false);
  assert.equal(canStreamVoice({ profile: npc, language, speech: { voice: npc.id } }), false);
  assert.equal(canStreamVoice({ profile: npc, language, speech: { provider: "vox", voice: npc.id } }), true);
});

test("requires a configured HTTPS inference server and a key", async () => {
  for (const url of ["http://voice.example", "https://voice.example/?redirect=1", "https://user@voice.example", "invalid"]) {
    assert.equal(voxConfig({ NARA_VOXCPM_URL: url, NARA_VOXCPM_API_KEY: "test" }), null);
  }
  assert.equal(voxConfig({ NARA_VOXCPM_URL: "https://voice.example" }), null);
  assert.equal(vox.url, "https://voice.example/v1/audio/speech");
  assert.deepEqual(await turnAvailability(undefined, true).json(), { managed: false, voxCpm: true });
});

test("signs the VoxCPM2 speaker, style, and dialogue role and streams 48 kHz PCM", async () => {
  const turn = await handleTurn(post("/api/turn", { kind: "followup", language, speaker: speaker.id, speechStyle: "formal" }),
    () => Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] }), {
      managedKey: "sk-" + "t".repeat(15),
      speechGrant: (...args) => authorizeSpeech(vox, ...args)
    });
  const body = { ...await turn.json(), language };
  assert.equal(body.text, text);
  assert.equal(body.speech.provider, "vox");
  assert.equal(body.speech.style, "formal");
  assert.equal(body.speech.kind, "followup");
  assert.ok(!JSON.stringify(body).includes(vox.key));
  assert.equal((await streamSpeech(post("/api/speech", { ...body, language: "en" }), vox,
    () => assert.fail("quota spent"))).status, 403);
  for (const update of [{ provider: "eleven" }, { style: "casual" }, { voice: "Male_Adult_01" }, { kind: "feedback" }, { kind: undefined }]) {
    const tampered = { ...body, speech: { ...body.speech, ...update } };
    assert.equal((await streamSpeech(post("/api/speech", tampered), vox, () => assert.fail("quota spent"))).status, 403);
  }
  const response = await streamSpeech(post("/api/speech", body), vox, () => true, (url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(url, vox.url);
    assert.equal(options.headers.Authorization, "Bearer " + vox.key);
    assert.equal(payload.voice, "nadia-id");
    assert.equal(payload.model, "openbmb/VoxCPM2");
    assert.match(payload.input, /^\(Speak natural Indonesian.*Thoughtful and focused/);
    assert.ok(payload.input.endsWith(")" + text));
    assert.equal(payload.response_format, "pcm");
    assert.equal(payload.stream_format, "audio");
    return new Response(Uint8Array.of(1, 2, 3, 4), { headers: { "Content-Type": "audio/pcm" } });
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Nara-Sample-Rate"), "48000");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), Uint8Array.of(1, 2, 3, 4));
  const invalid = await streamSpeech(post("/api/speech", body), vox, () => true, () => Response.json({ message: "wrong format" }));
  assert.equal(invalid.status, 502);
});

test("plays warmed PCM before the stream ends and replays split samples at the original rate", async t => {
  const line = { text, language, speech: { provider: "vox" } };
  const prefix = new Uint8Array(11521);
  prefix[1] = 128;
  let upstream;
  const requests = t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(stream) {
      upstream = stream;
      stream.enqueue(prefix);
    }
  }), { headers: { "Content-Type": "application/octet-stream", "X-Nara-Sample-Rate": "48000" } }));
  const decoded = [];
  const audio = {
    currentTime: 0,
    createBuffer(channels, frames, rate) {
      const samples = new Float32Array(frames);
      decoded.push({ rate, samples });
      assert.equal(channels, 1);
      return { duration: frames / rate, getChannelData: () => samples };
    },
    createBufferSource() {
      return { connect() {}, disconnect() {}, start() { setImmediate(() => this.onended?.()); } };
    }
  };
  assert.equal(await prepareStreamSpeech(line), true);
  const started = Promise.withResolvers();
  const playing = playStreamSpeech(line, audio, {}, new AbortController(), started.resolve);
  await started.promise;
  assert.equal(decoded[0].samples[0], -1);
  upstream.enqueue(Uint8Array.of(64));
  upstream.close();
  assert.equal(await playing, true);
  assert.deepEqual(decoded.at(-1), { rate: 48000, samples: Float32Array.of(.5) });
  const replayStart = decoded.length;
  assert.equal(await playStreamSpeech(line, audio, {}, new AbortController()), true);
  const replayed = decoded.slice(replayStart).flatMap(({ samples }) => Array.from(samples));
  assert.equal(replayed.length, 5761);
  assert.equal(replayed[0], -1);
  assert.equal(replayed.at(-1), .5);
  assert.ok(decoded.every(sample => sample.rate === 48000));
  assert.equal(requests.mock.callCount(), 1);
});

test("only the managed live model handles audience turns and consumes its quota", async () => {
  const body = { kind: "question", language, model: "arbitrary-client-model" };
  const legacy = () => {
    const request = post("/api/turn", body);
    request.headers.set("X-Nara-Key", "sk-" + "p".repeat(20));
    return request;
  };
  const missing = await handleTurn(legacy(), () => assert.fail("upstream contacted"));
  assert.equal(missing.status, 503);
  assert.deepEqual(await missing.json(), { error: "provider" });
  const managedKey = "sk-" + "m".repeat(20);
  let reserved = 0;
  const generated = await handleTurn(legacy(), (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer " + managedKey);
    assert.equal(JSON.parse(options.body).model, "gpt-6.1-sol");
    return Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
  }, { managedKey, reserveManaged: () => ++reserved === 1 });
  assert.deepEqual(await generated.json(), { text });
  assert.equal(reserved, 1);
});

function rehearsal(options = {}) {
  const played = [];
  const session = new PracticeSession({ report() {}, stop() {}, finish() {}, play: line => played.push(line), ...options });
  session.start(0, [{ profile: speaker, seat: 7 }], { language, minutes: 3 }, { pages: [{ text: "Materi" }] });
  return { session, played };
}

test("prefetches live speech and reveals text when the first audio block is ready", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ text, speech: { provider: "vox", voice: speaker.id } }));
  const voice = Promise.withResolvers();
  let prepared;
  const { session, played } = rehearsal({ syncVoice: () => true, prepare: line => {
    prepared = line;
    return voice.promise;
  } });
  session.invite();
  assert.equal(session.waitStatus(true).stage, "text");
  const reveal = session.reveal();
  await nextTask();
  assert.equal(prepared.text, text);
  assert.equal(session.waitStatus().stage, "voice");
  assert.equal(session.caption, null);
  voice.resolve(true);
  await reveal;
  assert.equal(session.caption.text, text);
  assert.equal(played[0].speech, prepared.speech);
  assert.equal(played[0].seat, 7);
  assert.equal(session.waitStatus(), null);
});

test("allows text first and publishes each live turn only once", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ text }));
  for (const sync of [true, false]) {
    const voice = Promise.withResolvers();
    const { session, played } = rehearsal({ syncVoice: () => sync, prepare: () => voice.promise });
    session.invite();
    const reveal = session.reveal();
    await nextTask();
    if (sync) {
      assert.equal(session.phase, "thinking");
      session.showText();
    }
    assert.equal(session.caption.text, text);
    voice.resolve(true);
    await reveal;
    assert.equal(played.length, 1);
  }
});

test("offers a live retry when a question fails without inserting a scripted turn", async t => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "provider" }, { status: 503 }));
  const { session, played } = rehearsal();
  session.invite();
  await session.reveal();
  assert.equal(session.phase, "retry");
  assert.equal(session.turns.length, 0);
  assert.equal(session.waitStatus(), null);
  fetchMock.mock.mockImplementation(async () => Response.json({ text }));
  await session.retry();
  assert.equal(session.phase, "answer");
  assert.equal(played[0].text, text);
});
