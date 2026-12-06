import { pcmRate } from "./voice-cast.js";

const pcmBytes = seconds => pcmRate * 2 * seconds;
const prepared = new WeakMap();
const rendered = new WeakMap();

async function openSpeech(line, controller, sessionSignal) {
  const timer = setTimeout(() => controller.abort(), 33500);
  const signals = [controller.signal];
  if (sessionSignal) signals.push(sessionSignal);
  let reader;
  try {
    const response = await fetch("/api/speech", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: line.text, language: line.language, speech: line.speech }),
      signal: AbortSignal.any(signals)
    });
    const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    const pcm = type === "application/octet-stream" && Number(response.headers.get("X-Nara-Sample-Rate")) === pcmRate;
    if (!response.ok || !response.body || !pcm) {
      await response.body?.cancel();
      return null;
    }
    reader = response.body.getReader();
    const mode = response.headers.get("X-Nara-Voice-Mode") === "shared" ? "shared" : "library";
    const initialBytes = pcmBytes(.12);
    const limit = pcmBytes(120);
    const prefix = [];
    let bytes = 0;
    while (bytes < initialBytes) {
      const { done, value } = await reader.read();
      if (done) {
        if (bytes && bytes % 2 === 0) return { reader, prefix, done: true, mode };
        break;
      }
      bytes += value.length;
      if (bytes > limit) break;
      prefix.push(value);
    }
    if (bytes >= initialBytes && bytes <= limit) return { reader, prefix, done: false, mode };
  } catch {
    // A failed or canceled request leaves the live dialogue available as text.
  } finally { clearTimeout(timer); }
  reader?.cancel().catch(() => {});
  return null;
}

function getSpeechLoad(line, signal) {
  let load = prepared.get(line.speech);
  if (!load) {
    const controller = new AbortController();
    load = { controller, opened: openSpeech(line, controller, signal) };
    prepared.set(line.speech, load);
  }
  return load;
}

export function prepareStreamSpeech(line, signal) {
  if (rendered.has(line.speech)) return Promise.resolve(true);
  return getSpeechLoad(line, signal).opened.then(Boolean);
}

// Play the same request that warmed the first PCM block and cache it for replay.
export async function playStreamSpeech(line, audio, output, controller, onStart) {
  const signal = controller.signal;
  if (signal.aborted) return false;
  const cached = rendered.get(line.speech);
  const load = cached ? null : getSpeechLoad(line);
  if (load) prepared.delete(line.speech);
  const sources = new Set();
  let reader, drained;
  const stop = () => {
    load?.controller.abort();
    for (const source of sources) {
      source.onended = null;
      try { source.stop(); } catch {}
      source.disconnect();
    }
    sources.clear();
    reader?.cancel().catch(() => {});
    drained?.();
  };
  signal.addEventListener("abort", stop, { once: true });
  let timer, started = false;
  let nextTime = 0;
  try {
    const opened = cached ? { reader: cached.audio.stream().getReader(), prefix: [], done: false, mode: cached.mode } : await load.opened;
    reader = opened?.reader;
    if (!opened || signal.aborted) return false;
    const watch = (ms = 6000) => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), ms);
    };
    const chunks = [];
    const initialBytes = pcmBytes(.12);
    const blockBytes = pcmBytes(.04);
    const byteLimit = pcmBytes(120);
    let pending = new Uint8Array(0);
    let bytes = 0;
    const append = value => {
      bytes += value.length;
      if (bytes > byteLimit) return false;
      if (!cached) chunks.push(value);
      const data = new Uint8Array(pending.length + value.length);
      data.set(pending);
      data.set(value, pending.length);
      pending = data;
      return true;
    };
    for (const value of opened.prefix) if (!append(value)) return false;
    let done = opened.done;
    for (;;) {
      const minBytes = started ? blockBytes : initialBytes;
      if (pending.length >= minBytes || (done && pending.length >= 2)) {
        const frames = Math.floor(pending.length / 2);
        const buffer = audio.createBuffer(1, frames, pcmRate);
        const samples = buffer.getChannelData(0);
        const pcm = new DataView(pending.buffer, pending.byteOffset);
        for (let i = 0; i < frames; i++) samples[i] = pcm.getInt16(i * 2, true) / 32768;
        pending = pending.slice(frames * 2);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(output);
        sources.add(source);
        source.onended = () => {
          source.disconnect();
          sources.delete(source);
          if (!sources.size) drained?.();
        };
        const start = Math.max(audio.currentTime + .016, nextTime);
        source.start(start);
        nextTime = start + buffer.duration;
        if (!started) { started = true; onStart?.(opened.mode); }
      }
      if (done) break;
      watch();
      const packet = await reader.read();
      if (signal.aborted) return false;
      done = packet.done;
      if (!done && !append(packet.value)) return false;
    }
    if (!started || pending.length) return false;
    clearTimeout(timer);
    if (!cached) rendered.set(line.speech, { audio: new Blob(chunks), mode: opened.mode });
    if (sources.size) {
      watch((Math.max(0, nextTime - audio.currentTime) + 3) * 1000);
      await new Promise(resolve => { drained = resolve; });
    }
    return !signal.aborted;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    stop();
  }
}
