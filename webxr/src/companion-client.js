import { deckExtension, deckExtensions, deckPartBytes, maxDeckBytes, pairCode, validPairCode } from "./companion-protocol.js";

const endpoint = "/api/companion";
const storageKey = role => "nara.companion." + role;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export class CompanionError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function deviceName(language = "id") {
  const agent = navigator.userAgent;
  if (/Quest|OculusBrowser/i.test(agent)) return "Meta Quest";
  if (/Pico/i.test(agent)) return "Pico";
  if (/iPad|Tablet/i.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return "Tablet";
  if (/Mobile|Android|iPhone/i.test(agent)) return language === "id" ? "HP" : "Phone";
  return language === "id" ? "Laptop / PC" : "Computer";
}

function remembered(role) {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey(role)));
    if (data?.role === role && typeof data.code === "string" && validPairCode(data.code) && data.id && data.token) return data;
  } catch {}
  return null;
}

async function send(url, options, signal) {
  const timeout = AbortSignal.timeout(30000);
  try {
    const response = await fetch(url, {
      ...options, cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new CompanionError(error.error || "server", response.status);
    }
    return response;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw error instanceof CompanionError ? error : new CompanionError("network");
  }
}

async function retryPart(run, signal) {
  try { return await run(); } catch (error) {
    if (signal?.aborted || (error.status && ![409, 429, 502, 503, 504].includes(error.status))) throw error;
    await delay(800);
    return run();
  }
}

export class CompanionLink {
  constructor(role, { snapshot, update }) {
    this.role = role;
    this.snapshot = snapshot;
    this.update = update;
    this.identity = remembered(role);
    this.state = null;
    this.previewId = "";
    this.generation = 0;
    this.syncing = false;
  }

  save(identity) {
    clearTimeout(this.timer);
    this.generation++;
    this.identity = identity;
    this.state = null;
    this.previewId = "";
    this.syncing = false;
    try {
      if (identity) sessionStorage.setItem(storageKey(this.role), JSON.stringify(identity));
      else sessionStorage.removeItem(storageKey(this.role));
    } catch {}
  }

  async connect(action, name, value = "") {
    const code = pairCode(value);
    if (action === "join" && !validPairCode(code)) throw new CompanionError("code", 400);
    const response = await send(endpoint + "/pair", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, code, name: name.trim(), role: this.role })
    });
    this.save(await response.json());
    this.update(null, null);
    this.resume();
  }

  api(identity, params = {}, options = {}, signal) {
    if (!identity || this.identity !== identity) throw new CompanionError("device", 401);
    const query = new URLSearchParams({ code: identity.code, ...params });
    return send(endpoint + "?" + query, {
      ...options, headers: { ...options.headers, Authorization: "Bearer " + identity.id + "." + identity.token }
    }, signal);
  }

  async command(action, body = {}, { identity = this.identity, signal } = {}) {
    const response = await this.api(identity, {}, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action })
    }, signal);
    return response.json();
  }

  resume() {
    if (!this.identity || this.syncing) return;
    clearTimeout(this.timer);
    this.sync();
  }

  async sync() {
    const generation = this.generation;
    this.syncing = true;
    try {
      const payload = this.snapshot?.() || {};
      if (payload.preview?.id === this.previewId) delete payload.preview;
      const value = await this.command("sync", payload);
      if (generation !== this.generation) return;
      this.previewId = value.previewId;
      this.state = value;
      this.update(value, null);
    } catch (error) {
      if (generation !== this.generation) return;
      if ([401, 404, 410].includes(error.status)) this.save(null);
      this.update(this.state, error);
    } finally {
      if (generation === this.generation) {
        this.syncing = false;
        if (this.identity) this.timer = setTimeout(() => this.resume(),
          this.role === "companion" && document.hidden ? 12000 : 3000);
      }
    }
  }

  async leave() {
    const pending = this.command("leave").catch(() => {});
    this.save(null);
    this.update(null, null);
    await pending;
  }

  async upload(target, file, progress) {
    if (!file || !file.size || file.size > maxDeckBytes || !deckExtensions.includes(deckExtension(file.name))) {
      throw new CompanionError("file", 400);
    }
    const identity = this.identity;
    const { transfer } = await this.command("begin", { target, name: file.name, size: file.size }, { identity });
    try {
      for (let index = 0; index < transfer.parts; index++) {
        const part = file.slice(index * deckPartBytes, (index + 1) * deckPartBytes);
        await retryPart(() => this.api(identity, { action: "upload", id: transfer.id, index }, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: part
        }));
        progress(Math.min(file.size, (index + 1) * deckPartBytes), file.size);
      }
    } catch (error) {
      await this.command("cancel", { id: transfer.id }, { identity }).catch(() => {});
      throw error;
    } finally {
      this.resume();
    }
    return transfer;
  }

  async receive(transfer, progress, signal) {
    const identity = this.identity;
    const { transfer: claimed } = await this.command("claim", { id: transfer.id }, { identity, signal });
    const parts = [];
    let bytes = 0;
    for (let index = 0; index < claimed.parts; index++) {
      const part = await retryPart(async () => {
        const response = await this.api(identity, { action: "download", id: claimed.id, index }, {}, signal);
        return response.arrayBuffer();
      }, signal);
      if (part.byteLength !== Math.min(deckPartBytes, claimed.size - bytes)) throw new CompanionError("transfer", 422);
      parts.push(part);
      bytes += part.byteLength;
      progress(bytes, claimed.size);
    }
    if (bytes !== claimed.size) throw new CompanionError("transfer", 422);
    return new File(parts, claimed.name);
  }

  async getPreview(target, image, signal) {
    const response = await this.api(this.identity, { action: "preview", target, image }, {}, signal);
    return response.blob();
  }
}
