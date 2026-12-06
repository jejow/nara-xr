const maximumClipBytes = 2 * 1024 * 1024;
const prepared = new WeakMap();
const rendered = new WeakMap();

async function openSpeech(line, controller, sessionSignal) {
  const signals = [controller.signal, AbortSignal.timeout(49000)];
  if (sessionSignal) signals.push(sessionSignal);
  let reader;
  try {
    const response = await fetch("/api/speech", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: line.text, language: line.language, speech: line.speech }),
      signal: AbortSignal.any(signals)
    });
    const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    if (!response.ok || !response.body || type !== "audio/mpeg" ||
        Number(response.headers.get("Content-Length")) > maximumClipBytes) {
      await response.body?.cancel();
      return null;
    }
    reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes ? new Blob(chunks, { type }) : null;
      bytes += value.length;
      if (bytes > maximumClipBytes) break;
      chunks.push(value);
    }
  } catch {
    // A failed or canceled audio request leaves the dialogue available as text.
  } finally { reader?.cancel().catch(() => {}); }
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

export async function playStreamSpeech(line, audio, output, controller, onStart) {
  const signal = controller.signal;
  if (signal.aborted) return false;
  const cached = rendered.get(line.speech);
  const load = cached ? null : getSpeechLoad(line);
  const stopDownload = () => load?.controller.abort();
  signal.addEventListener("abort", stopDownload, { once: true });
  let source, stopPlayback;
  try {
    const clip = cached ?? await load.opened;
    if (!clip || signal.aborted) return false;
    const buffer = await audio.decodeAudioData(await clip.arrayBuffer());
    if (!buffer.length || signal.aborted) return false;
    source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    return await new Promise(resolve => {
      stopPlayback = () => {
        try { source.stop(); } catch {}
        resolve(false);
      };
      signal.addEventListener("abort", stopPlayback, { once: true });
      source.onended = () => resolve(true);
      source.start();
      rendered.set(line.speech, clip);
      onStart?.();
    });
  } finally {
    if (load && prepared.get(line.speech) === load) prepared.delete(line.speech);
    signal.removeEventListener("abort", stopDownload);
    if (stopPlayback) signal.removeEventListener("abort", stopPlayback);
    if (source) {
      source.onended = null;
      source.disconnect();
    }
  }
}
