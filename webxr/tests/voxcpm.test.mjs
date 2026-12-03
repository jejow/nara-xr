import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import catalog from "../public/media/AvatarCatalog.json" with { type: "json" };
import { buildTurn, handleTurn, turnAvailability } from "../src/api.js";
import { PracticeSession } from "../src/session.js";
import { playStreamSpeech } from "../src/stream-speech.js";
import { canStreamVoice, castRecording, castReference, voiceIdentity } from "../src/voice-cast.js";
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
const services = { vox };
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

test("each avatar has a distinct reference in each language and its own clips in both styles", async () => {
  const script = JSON.parse(await readFile(new URL("../public/media/OfflineScript.json", import.meta.url), "utf8")).lines;
  const session = new PracticeSession({ script });
  const identities = new Set();
  const referenceHashes = new Set();
  for (const language of ["id", "en"]) {
    for (const profile of catalog.entries) {
      const identity = voiceIdentity(profile, language);
      assert.ok(identity);
      identities.add(identity);
      const reference = await readFile(new URL("../public" + castReference(profile, language), import.meta.url));
      referenceHashes.add(createHash("sha256").update(reference).digest("hex"));
      for (const speechStyle of ["formal", "casual"]) {
        session.start(0, [], { language, speechStyle, minutes: 3 }, { pages: [{ text: "Materi" }] });
        for (const key of ["question_1", "question_2", "feedback"]) {
          const line = session.local(key, profile);
          assert.equal(line.language, language);
          assert.equal(line.voice, speechStyle === "formal" ? "formal_" + key : key);
          const { path, source } = castRecording(line);
          assert.equal(path, "/media/voxcpm2/" + profile.id + "/" + line.voice + "_" + language + ".ogg");
          assert.equal(source, "voxRecorded");
          const bytes = await readFile(new URL("../public" + path, import.meta.url));
          assert.equal(bytes.toString("ascii", 0, 4), "OggS");
          assert.ok(bytes.length > 8000);
          const moved = { ...line, seat: 19 };
          assert.deepEqual(castRecording(moved), castRecording(line));
        }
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
  assert.equal(canStreamVoice({ profile: npc, language, speech: { provider: "vox", voice: speaker.id } }, true), false);
  assert.equal(canStreamVoice({ profile: npc, language, speech: { voice: npc.id } }, true), false);
  assert.equal(canStreamVoice({ profile: npc, language, speech: { provider: "vox", voice: npc.id } }, true), true);
});

test("requires a configured HTTPS inference server and a key", async () => {
  for (const url of ["http://voice.example", "https://voice.example/?redirect=1", "https://user@voice.example", "invalid"]) {
    assert.equal(voxConfig({ NARA_VOXCPM_URL: url, NARA_VOXCPM_API_KEY: "test" }), null);
  }
  assert.equal(voxConfig({ NARA_VOXCPM_URL: "https://voice.example" }), null);
  assert.equal(vox.url, "https://voice.example/v1/audio/speech");
  assert.equal((await turnAvailability(undefined, [], true).json()).voxCpm, true);
});

test("signs the VoxCPM2 speaker, style, and dialogue role and streams 48 kHz PCM", async () => {
  const turn = await handleTurn(post("/api/turn", { kind: "followup", language, speaker: speaker.id, speechStyle: "formal" }),
    () => Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] }), {
      managedKey: "sk-" + "t".repeat(15),
      speechGrant: (...args) => authorizeSpeech(services, ...args)
    });
  const body = { ...await turn.json(), language };
  assert.equal(body.text, text);
  assert.equal(body.speech.provider, "vox");
  assert.equal(body.speech.style, "formal");
  assert.equal(body.speech.kind, "followup");
  assert.ok(!JSON.stringify(body).includes(vox.key));
  assert.equal((await streamSpeech(post("/api/speech", { ...body, language: "en" }), services,
    () => assert.fail("quota spent"))).status, 403);
  for (const update of [{ provider: "eleven" }, { style: "casual" }, { voice: "Male_Adult_01" }, { kind: "feedback" }, { kind: undefined }]) {
    const tampered = { ...body, speech: { ...body.speech, ...update } };
    assert.equal((await streamSpeech(post("/api/speech", tampered), services, () => assert.fail("quota spent"))).status, 403);
  }
  const response = await streamSpeech(post("/api/speech", body), services, () => true, (url, options) => {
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
  const invalid = await streamSpeech(post("/api/speech", body), services, () => true, () => Response.json({ message: "wrong format" }));
  assert.equal(invalid.status, 502);
});

test("plays and replays VoxCPM2 at the original rate across split PCM samples", async t => {
  const line = { text, speech: { provider: "vox" } };
  const requests = t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(Uint8Array.of(0, 128, 0));
      stream.enqueue(Uint8Array.of(64));
      stream.close();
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
  for (let replay = 0; replay < 2; replay++) {
    assert.equal(await playStreamSpeech(line, language, audio, {}, new AbortController()), true);
    assert.deepEqual(decoded.at(-1), { rate: 48000, samples: Float32Array.of(-1, .5) });
  }
  assert.equal(requests.mock.callCount(), 1);
});
