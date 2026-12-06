import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readRequestJson } from "../src/api.js";
import { deckExtension, deckExtensions, deckPartBytes, maxDeckBytes, maxPreviewLength,
  pairAlphabet, pairCode, validPairCode } from "../src/companion-protocol.js";

const roomLifetime = 3 * 60 * 60 * 1000;
const transferLifetime = 15 * 60 * 1000;
const onlineWindow = 45000;
const heartbeat = 12000;
const deviceLimit = 12;
const cache = { "Cache-Control": "no-store" };
const memberId = /^[a-f0-9]{16}$/;
const transferId = /^[a-f0-9]{24}$/;
const previewId = /^[a-zA-Z0-9_-]{1,48}$/;
const previewImage = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const phases = new Set(["setup", "presenting", "invite", "thinking", "answer", "retry", "done"]);
const timedPhases = new Set(["presenting", "invite", "thinking", "answer", "retry"]);
const rooms = new Set(["university", "if110", "oxford"]);
const roles = new Set(["presenter", "companion"]);
const reply = (value, status = 200) => Response.json(value, { status, headers: cache });
const roomKey = code => "rooms/" + code;
const partPrefix = (code, id) => "decks/" + code + "/" + id + "/";
const partKey = (code, id, index) => partPrefix(code, id) + index;
const hash = value => createHash("sha256").update(value).digest("hex");
const cut = (value, limit) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, limit) : "";

class Fault extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function requireValue(value, status, code) {
  if (!value) throw new Fault(status, code);
  return value;
}

function integer(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function cleanActivity(value, now) {
  if (!value || typeof value !== "object") return null;
  const phase = phases.has(value.phase) ? value.phase : "setup";
  const seconds = integer(value.seconds, 0, 600);
  const endAt = timedPhases.has(phase) && value.paused !== true ? integer(value.endAt, now - 60000, now + 601000) : null;
  return {
    phase, room: rooms.has(value.room) ? value.room : "university",
    xr: value.xr === true, ready: value.ready === true, mic: value.mic === true,
    loadingDeck: value.loadingDeck === true, paused: value.paused === true,
    slide: integer(value.slide, 1, 60), total: integer(value.total, 1, 60),
    seconds: endAt === null ? seconds : null, endAt,
    title: cut(value.title, 130), speaker: cut(value.speaker, 80), caption: cut(value.caption, 420),
    viewId: typeof value.viewId === "string" && previewId.test(value.viewId) ? value.viewId : ""
  };
}

function cleanPreview(value) {
  if (!value || typeof value.id !== "string" || !previewId.test(value.id) ||
      typeof value.jpeg !== "string" || value.jpeg.length > maxPreviewLength || !previewImage.test(value.jpeg)) return null;
  return { id: value.id, jpeg: value.jpeg };
}

async function roomEntry(store, code, now) {
  const entry = requireValue(await store.getWithMetadata(roomKey(code), { type: "json" }), 404, "room");
  if (entry.data.expiresAt <= now) {
    await removeRoom(store, code).catch(() => {});
    throw new Fault(410, "expired");
  }
  return entry;
}

async function updateRoom(store, code, now, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, etag } = await roomEntry(store, code, now);
    const { value, unchanged } = change(data);
    if (unchanged) return value;
    const write = await store.setJSON(roomKey(code), data, { onlyIfMatch: etag });
    if (write.modified) return value;
  }
  throw new Fault(409, "busy");
}

function authenticate(room, request) {
  const [, id, secret] = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{16})\.([a-f0-9]{64})$/) || [];
  const device = id && room.devices[id];
  requireValue(device && timingSafeEqual(Buffer.from(device.key, "hex"), Buffer.from(hash(secret), "hex")), 401, "device");
  return device;
}

const online = (device, now) => now - device.seenAt < onlineWindow;
const activeTransfer = transfer => transfer && ["uploading", "queued", "loading"].includes(transfer.state);
const stalledTransfer = (transfer, now) => ["uploading", "loading"].includes(transfer?.state) &&
  now - transfer.updatedAt >= transferLifetime;

function transferView(transfer) {
  if (!transfer) return null;
  const { id, name, size, parts, received, state, updatedAt, error } = transfer;
  return { id, name, size, parts, received, state, updatedAt, error };
}

function roomView(room, device, now) {
  const visibleTransfer = transfer => stalledTransfer(transfer, now)
    ? { ...transferView(transfer), state: "failed" } : transferView(transfer);
  const result = { expiresAt: room.expiresAt, transfer: visibleTransfer(device.transfer) };
  if (device.role === "companion") result.devices = Object.values(room.devices).map(peer => ({
    id: peer.id, name: peer.name, role: peer.role, online: online(peer, now),
    seenAt: peer.seenAt, activity: peer.activity, previewId: peer.preview?.id,
    transfer: visibleTransfer(peer.transfer)
  }));
  return result;
}

function newDevice(role, name, now) {
  const token = randomBytes(32).toString("hex");
  const device = { id: randomBytes(8).toString("hex"), key: hash(token), role, name, seenAt: now };
  return { device, token };
}

async function pair(request, store, now) {
  const { body, error } = await readRequestJson(request, 4096);
  if (error) return error;
  const name = requireValue(cut(body?.name, 56), 400, "name");
  if (body.action === "create") {
    const { device, token } = newDevice("companion", name, now);
    const expiresAt = now + roomLifetime;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = Array.from({ length: 8 }, () => pairAlphabet[randomInt(pairAlphabet.length)]).join("");
      const result = await store.setJSON(roomKey(code), { expiresAt, devices: { [device.id]: device } }, { onlyIfNew: true });
      if (result.modified) return reply({ code, id: device.id, token, role: device.role, name, expiresAt }, 201);
    }
    throw new Fault(503, "server");
  }
  const code = pairCode(body.code);
  requireValue(body.action === "join" && validPairCode(code) && roles.has(body.role), 400, "code");
  const { device, token } = newDevice(body.role, name, now);
  return reply(await updateRoom(store, code, now, room => {
    if (Object.keys(room.devices).length >= deviceLimit) {
      const inactive = Object.values(room.devices)
        .filter(peer => !online(peer, now) && !activeTransfer(peer.transfer))
        .sort((left, right) => left.seenAt - right.seenAt)[0];
      if (inactive) delete room.devices[inactive.id];
    }
    requireValue(Object.keys(room.devices).length < deviceLimit, 409, "full");
    room.devices[device.id] = device;
    return { value: { code, id: device.id, token, role: device.role, name, expiresAt: room.expiresAt } };
  }));
}

async function removeParts(store, code, transfer) {
  if (transfer) await Promise.allSettled(Array.from({ length: transfer.parts }, (_, index) =>
    store.delete(partKey(code, transfer.id, index))));
}

function sync(room, device, body, now) {
  const activity = device.role === "presenter" ? cleanActivity(body.activity, now) : null;
  const preview = device.role === "presenter" ? cleanPreview(body.preview) : null;
  const activityChanged = activity && JSON.stringify(activity) !== JSON.stringify(device.activity);
  const previewChanged = preview && preview.id === activity?.viewId && preview.id !== device.preview?.id;
  const changed = activityChanged || previewChanged || now - device.seenAt >= heartbeat;
  if (activityChanged) {
    device.activity = activity;
    if (device.preview?.id !== activity.viewId) delete device.preview;
  }
  if (previewChanged) device.preview = preview;
  if (changed) device.seenAt = now;
  return { value: { ...roomView(room, device, now), previewId: device.preview?.id }, unchanged: !changed };
}

function startTransfer(room, device, body, now) {
  requireValue(device.role === "companion", 403, "role");
  const target = typeof body.target === "string" && memberId.test(body.target) && room.devices[body.target];
  requireValue(target?.role === "presenter" && online(target, now), 409, "offline");
  const name = cut(body.name, 255);
  const size = integer(body.size, 1, maxDeckBytes);
  requireValue(size && name && !/[\\/]/.test(name) && deckExtensions.includes(deckExtension(name)), 400, "file");
  const previous = target.transfer;
  requireValue(!["uploading", "loading"].includes(previous?.state) || stalledTransfer(previous, now), 409, "transferBusy");
  const transfer = {
    id: randomBytes(12).toString("hex"), owner: device.id, name, size, parts: Math.ceil(size / deckPartBytes),
    state: "uploading", received: 0, updatedAt: now
  };
  target.transfer = transfer;
  return { value: { transfer: transferView(transfer), previous } };
}

function findTransfer(room, id) {
  requireValue(typeof id === "string" && transferId.test(id), 400, "transfer");
  const target = Object.values(room.devices).find(peer => peer.transfer?.id === id);
  requireValue(target, 404, "transfer");
  return target.transfer;
}

function findUpload(room, device, id) {
  const transfer = findTransfer(room, id);
  requireValue(device.role === "companion" && transfer.owner === device.id, 403, "role");
  return transfer;
}

function findDownload(device, id) {
  const transfer = device.transfer;
  requireValue(device.role === "presenter" && transfer && transfer.id === id, 403, "role");
  return transfer;
}

function transferStep(room, device, body, now) {
  const transfer = body.action === "cancel" ? findUpload(room, device, body.id) : findDownload(device, body.id);
  if (body.action === "claim") {
    requireValue(["queued", "loading"].includes(transfer.state) && !stalledTransfer(transfer, now), 409, "transfer");
    transfer.state = "loading";
    transfer.updatedAt = now;
    return { value: { transfer: transferView(transfer) } };
  }
  if (body.action === "cancel") {
    requireValue(["uploading", "queued", "failed"].includes(transfer.state), 409, "transferBusy");
  } else {
    requireValue(["loading", "loaded", "failed"].includes(transfer.state), 409, "transfer");
    if (transfer.state !== "loading") return { value: { transfer: transferView(transfer), drop: transfer }, unchanged: true };
  }
  transfer.state = body.action === "finish" && body.loaded === true ? "loaded" : "failed";
  transfer.error = transfer.state === "failed" ? cut(body.error, 150) || "transfer" : undefined;
  transfer.updatedAt = now;
  return { value: { transfer: transferView(transfer), drop: transfer } };
}

function indexOf(url, transfer) {
  const raw = url.searchParams.get("index");
  requireValue(raw && /^\d{1,3}$/.test(raw), 400, "part");
  const index = Number(raw);
  requireValue(index < transfer.parts, 400, "part");
  return index;
}

async function readPart(request, size) {
  requireValue(request.headers.get("Content-Type") === "application/octet-stream" && request.body, 415, "type");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel().catch(() => {});
      throw new Fault(413, "part");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  requireValue(offset === size, 400, "part");
  return bytes.buffer;
}

async function uploadPart(request, store, code, url, now) {
  const { data: room } = await roomEntry(store, code, now);
  const transfer = findUpload(room, authenticate(room, request), url.searchParams.get("id"));
  requireValue(["uploading", "queued"].includes(transfer.state) &&
    now - transfer.updatedAt < transferLifetime, 409, "transfer");
  const index = indexOf(url, transfer);
  if (index < transfer.received) return reply({ transfer: transferView(transfer) });
  requireValue(transfer.state === "uploading" && index === transfer.received, 409, "partOrder");
  const key = partKey(code, transfer.id, index);
  const bytes = await readPart(request, Math.min(deckPartBytes, transfer.size - index * deckPartBytes));
  const written = await store.set(key, bytes, { onlyIfNew: true });
  try {
    return reply(await updateRoom(store, code, now, latest => {
      const current = findUpload(latest, authenticate(latest, request), transfer.id);
      requireValue(["uploading", "queued"].includes(current.state), 409, "transfer");
      if (index < current.received) return { value: { transfer: transferView(current) }, unchanged: true };
      requireValue(index === current.received, 409, "partOrder");
      current.received++;
      current.updatedAt = now;
      if (current.received === current.parts) current.state = "queued";
      return { value: { transfer: transferView(current) } };
    }));
  } catch (error) {
    if (written.modified && [401, 403, 404, 410].includes(error.status)) await store.delete(key).catch(() => {});
    throw error;
  }
}

async function download(request, store, code, url, now) {
  const { data: room } = await roomEntry(store, code, now);
  const device = authenticate(room, request);
  if (url.searchParams.get("action") === "preview") {
    requireValue(device.role === "companion", 403, "role");
    const id = url.searchParams.get("target");
    const preview = id && memberId.test(id) && room.devices[id]?.preview;
    requireValue(preview && preview.id === url.searchParams.get("image"), 404, "preview");
    return new Response(Buffer.from(preview.jpeg.split(",")[1], "base64"), {
      headers: { ...cache, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" }
    });
  }
  requireValue(url.searchParams.get("action") === "download", 400, "action");
  const transfer = findDownload(device, url.searchParams.get("id"));
  requireValue(transfer.state === "loading" && now - transfer.updatedAt < transferLifetime, 409, "transfer");
  const part = await store.get(partKey(code, transfer.id, indexOf(url, transfer)), { type: "arrayBuffer" });
  requireValue(part, 404, "part");
  return new Response(part, { headers: { ...cache, "Content-Type": "application/octet-stream" } });
}

export async function handleCompanion(request, store, now = Date.now()) {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    requireValue(!origin || origin === url.origin, 403, "origin");
    if (url.pathname === "/api/companion/pair") {
      requireValue(request.method === "POST", 405, "method");
      requireValue(request.headers.get("Content-Type")?.startsWith("application/json"), 415, "type");
      return await pair(request, store, now);
    }
    const code = pairCode(url.searchParams.get("code"));
    requireValue(validPairCode(code), 400, "code");
    if (request.method === "GET") return await download(request, store, code, url, now);
    requireValue(request.method === "POST", 405, "method");
    if (url.searchParams.get("action") === "upload") return await uploadPart(request, store, code, url, now);
    requireValue(request.headers.get("Content-Type")?.startsWith("application/json"), 415, "type");
    const { body, error } = await readRequestJson(request, maxPreviewLength + 8192);
    if (error) return error;
    const action = body?.action;
    const result = await updateRoom(store, code, now, room => {
      const device = authenticate(room, request);
      if (action === "sync") return sync(room, device, body, now);
      if (action === "begin") return startTransfer(room, device, body, now);
      if (["claim", "finish", "cancel"].includes(action)) return transferStep(room, device, body, now);
      if (action === "leave") {
        delete room.devices[device.id];
        return { value: { left: true, drop: device.transfer } };
      }
      throw new Fault(400, "action");
    });
    const { drop, previous, ...value } = result;
    await removeParts(store, code, drop || previous);
    return reply(value);
  } catch (error) {
    if (error instanceof Fault) return reply({ error: error.message }, error.status);
    console.error("NARA companion request failed", error.name);
    return reply({ error: "server" }, 503);
  }
}

export async function cleanCompanion(store, now = Date.now()) {
  for await (const page of store.list({ prefix: "rooms/", paginate: true })) {
    for (const { key } of page.blobs) {
      const room = await store.get(key, { type: "json" });
      if (!room || room.expiresAt > now) continue;
      await removeRoom(store, key.slice("rooms/".length));
    }
  }
}

async function removeRoom(store, code) {
  for await (const files of store.list({ prefix: "decks/" + code + "/", paginate: true })) {
    await Promise.all(files.blobs.map(({ key }) => store.delete(key)));
  }
  await store.delete(roomKey(code));
}
