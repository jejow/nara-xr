import assert from "node:assert/strict";
import test from "node:test";
import { cleanCompanion, handleCompanion } from "../netlify/companion.mjs";
import { createMemoryStore } from "../netlify/companion-memory.mjs";
import { deckPartBytes, maxDeckBytes, validPairCode } from "../src/companion-protocol.js";

const origin = "https://nara.example";
const started = 1838700000000;
const photo = "data:image/jpeg;base64,/9j/2Q==";

function setup() {
  const store = createMemoryStore();
  let now = started;
  const call = (path, options) => handleCompanion(new Request(origin + "/api/companion" + path, options), store, now);
  const json = (path, body) => call(path, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body)
  });
  const pairing = body => json("/pair", body);
  const create = async () => (await pairing({ action: "create", name: "Laptop" })).json();
  const join = async (room, name, role = "presenter") =>
    (await pairing({ action: "join", code: room.code, role, name })).json();
  const send = (device, params, options = {}) => call("?" + new URLSearchParams({ code: device.code, ...params }), {
    ...options, headers: { Authorization: "Bearer " + device.id + "." + device.token, ...options.headers }
  });
  const command = (device, action, body = {}) => send(device, {}, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action })
  });
  const part = (device, id, index, bytes) => send(device, { action: "upload", id, index }, {
    method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes
  });
  return { store, create, join, pairing, command, send, part, advance: ms => { now += ms; } };
}

test("pairs independent devices, merges simultaneous arrivals, and keeps state inside the invited room", async () => {
  const { create, join, pairing, command, send, advance } = setup();
  const laptop = await create();
  assert.ok(validPairCode(laptop.code));
  const [headset, phone, tablet] = await Promise.all([
    join(laptop, "Quest 2"), join(laptop, "Phone", "companion"), join(laptop, "Tablet", "companion")
  ]);
  const other = await create();
  assert.equal((await command({ ...other, code: laptop.code }, "sync")).status, 401);
  assert.equal((await pairing({ action: "join", code: "23456789", role: "presenter", name: "Unknown" })).status, 404);

  await command(headset, "sync", { activity: {
    phase: "presenting", room: "if110", ready: true, xr: true, slide: 2, total: 4,
    seconds: 90, mic: true, viewId: "slide-two", token: "not-published"
  }, preview: { id: "slide-two", jpeg: photo } });
  const state = await (await command(phone, "sync")).json();
  assert.equal(state.devices.length, 4);
  const device = state.devices.find(peer => peer.id === headset.id);
  assert.equal(device.activity.xr, true);
  assert.equal(device.activity.slide, 2);
  assert.equal(device.activity.mic, true);
  assert.equal(device.activity.token, undefined);
  assert.ok(!JSON.stringify(state).includes(headset.token));
  const preview = await send(tablet, { action: "preview", target: headset.id, image: device.previewId });
  assert.equal(preview.headers.get("Content-Type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), Uint8Array.of(255, 216, 255, 217));
  await command(headset, "sync", { activity: { phase: "presenting", slide: 3, total: 4, viewId: "slide-three" } });
  assert.equal((await send(tablet, { action: "preview", target: headset.id, image: "slide-two" })).status, 404);
  const endAt = started + 90000;
  await command(headset, "sync", { activity: { phase: "answer", seconds: 90, endAt } });
  const discussion = (await (await command(tablet, "sync")).json()).devices.find(peer => peer.id === headset.id);
  assert.equal(discussion.activity.phase, "answer");
  assert.equal(discussion.activity.endAt, endAt);
  assert.equal(discussion.activity.seconds, null);
  await command(headset, "sync", { activity: { phase: "thinking", seconds: 75 } });
  const review = (await (await command(tablet, "sync")).json()).devices.find(peer => peer.id === headset.id);
  assert.equal(review.activity.endAt, null);
  assert.equal(review.activity.seconds, 75);
  advance(46000);
  const resumed = await (await command(phone, "sync")).json();
  assert.equal(resumed.devices.find(peer => peer.id === headset.id).online, false);
  assert.equal(resumed.devices.find(peer => peer.id === phone.id).online, true);
});

test("delivers a deck in sized and ordered parts only to the chosen presenter", async () => {
  const { create, join, command, send, part, store } = setup();
  const laptop = await create();
  const [headset, other] = await Promise.all([join(laptop, "Pico 4"), join(laptop, "Quest 3")]);
  assert.equal((await command(laptop, "begin", { target: headset.id, name: "Huge.pptx", size: maxDeckBytes + 1 })).status, 400);
  assert.equal((await command(laptop, "begin", { target: headset.id, name: "../index.html", size: 48 })).status, 400);
  assert.equal((await command(headset, "begin", { target: other.id, name: "Deck.pptx", size: 17 })).status, 403);
  const value = await command(laptop, "begin", { target: headset.id, name: "Latihan.pptx", size: deckPartBytes + 11 });
  const { transfer } = await value.json();
  assert.equal(transfer.parts, 2);
  assert.equal((await part(laptop, transfer.id, 1, new Uint8Array(11))).status, 409);
  assert.equal((await part(laptop, transfer.id, 0, new Uint8Array(5))).status, 400);
  const bytes = new Uint8Array(deckPartBytes);
  bytes[0] = 74;
  bytes[bytes.length - 1] = 19;
  assert.equal((await part(laptop, transfer.id, 0, bytes)).status, 200);
  assert.equal((await (await part(laptop, transfer.id, 0, bytes)).json()).transfer.received, 1);
  const tail = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);
  assert.equal((await (await part(laptop, transfer.id, 1, tail)).json()).transfer.state, "queued");
  assert.equal((await (await command(headset, "sync")).json()).transfer.id, transfer.id);
  assert.equal((await (await command(other, "sync")).json()).transfer, null);
  assert.equal((await command(other, "claim", { id: transfer.id })).status, 403);
  assert.equal((await command(headset, "claim", { id: transfer.id })).status, 200);
  assert.equal((await send(laptop, { action: "download", id: transfer.id, index: 0 })).status, 403);
  const first = await send(headset, { action: "download", id: transfer.id, index: 0 });
  assert.deepEqual(new Uint8Array(await first.arrayBuffer()), bytes);
  const last = await send(headset, { action: "download", id: transfer.id, index: 1 });
  assert.deepEqual(new Uint8Array(await last.arrayBuffer()), tail);
  const loaded = await command(headset, "finish", { id: transfer.id, loaded: true });
  assert.equal((await loaded.json()).transfer.state, "loaded");
  assert.equal((await send(headset, { action: "download", id: transfer.id, index: 0 })).status, 409);
  assert.equal(await store.get("decks/" + laptop.code + "/" + transfer.id + "/0", { type: "arrayBuffer" }), null);
});

test("replaces a queued deck safely and clears files after disconnect or expiration", async () => {
  const { create, join, command, part, store, advance } = setup();
  const laptop = await create();
  const headset = await join(laptop, "Headset");
  const begin = async name => (await (await command(laptop, "begin", { target: headset.id, name, size: 12 })).json()).transfer;
  const first = await begin("First.ppt");
  assert.equal((await part(laptop, first.id, 0, new Uint8Array(12))).status, 200);
  const second = await begin("Second.pdf");
  assert.notEqual(second.id, first.id);
  assert.equal((await command(headset, "claim", { id: first.id })).status, 403);
  assert.equal(await store.get("decks/" + laptop.code + "/" + first.id + "/0", { type: "arrayBuffer" }), null);
  await part(laptop, second.id, 0, new Uint8Array(12));
  await command(headset, "leave");
  assert.equal((await command(headset, "sync")).status, 401);
  assert.equal(await store.get("decks/" + laptop.code + "/" + second.id + "/0", { type: "arrayBuffer" }), null);
  advance(3 * 60 * 60 * 1000 + 1);
  assert.equal((await command(laptop, "sync")).status, 410);
  await cleanCompanion(store, started + 3 * 60 * 60 * 1000 + 1);
  assert.equal(await store.get("rooms/" + laptop.code, { type: "json" }), null);
});

test("keeps queued decks through a long presentation and allows replacing a stalled load", async () => {
  const { create, join, command, part, advance, store } = setup();
  const laptop = await create();
  const headset = await join(laptop, "Headset");
  const begin = name => command(laptop, "begin", { target: headset.id, name, size: 12 });
  const { transfer } = await (await begin("First.pptx")).json();
  assert.equal((await part(laptop, transfer.id, 0, new Uint8Array(12))).status, 200);
  advance(16 * 60 * 1000);
  assert.equal((await (await command(headset, "sync")).json()).transfer.state, "queued");
  assert.equal((await command(headset, "claim", { id: transfer.id })).status, 200);
  advance(16 * 60 * 1000);
  assert.equal((await (await command(headset, "sync")).json()).transfer.state, "failed");
  assert.equal((await command(headset, "claim", { id: transfer.id })).status, 409);
  assert.equal((await begin("Second.pptx")).status, 200);
  assert.equal(await store.get("decks/" + laptop.code + "/" + transfer.id + "/0", { type: "arrayBuffer" }), null);
});
