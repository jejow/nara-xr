const rendered = new WeakMap();

// Fetch and play signed 16-bit mono PCM as it arrives. Network chunks can end mid-sample.
export async function playStreamSpeech(line, language, audio, output, controller, onStart) {
  const signal = controller.signal;
  const sources = new Set();
  let reader, drained;
  const stop = () => {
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
    const cached = rendered.get(line.speech);
    const watch = (ms = 6000) => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), ms);
    };
    const vox = line.speech.provider === "vox";
    watch(vox ? 12000 : 6000);
    const response = cached ? new Response(cached.body) : await fetch("/api/speech", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: line.text, language, speech: line.speech }), signal
    });
    if (!response.ok || !response.body || (!cached && !response.headers.get("Content-Type")?.startsWith("application/octet-stream"))) {
      await response.body?.cancel();
      return false;
    }
    const expectedRate = vox ? 48000 : 24000;
    const sampleRate = cached?.sampleRate ?? Number(response.headers.get("X-Nara-Sample-Rate") || expectedRate);
    if (sampleRate !== expectedRate) {
      await response.body.cancel();
      return false;
    }
    const initialBytes = sampleRate * 2 * .12;
    const blockBytes = sampleRate * 2 * .04;
    reader = response.body.getReader();
    const chunks = [];
    let pending = new Uint8Array(0);
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return false;
      if (!done) {
        bytes += value.length;
        if (bytes > sampleRate * 2 * 120) return false;
        if (!cached) chunks.push(value);
        const data = new Uint8Array(pending.length + value.length);
        data.set(pending);
        data.set(value, pending.length);
        pending = data;
        watch();
      }
      const minBytes = started ? blockBytes : initialBytes;
      if (pending.length >= minBytes || (done && pending.length >= 2)) {
        const frames = Math.floor(pending.length / 2);
        const buffer = audio.createBuffer(1, frames, sampleRate);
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
        if (!started) { started = true; onStart?.(); }
      }
      if (done) break;
    }
    if (!started || pending.length) return false;
    clearTimeout(timer);
    if (!cached) rendered.set(line.speech, { body: new Blob(chunks), sampleRate });
    if (sources.size) {
      timer = setTimeout(() => controller.abort(), (Math.max(0, nextTime - audio.currentTime) + 3) * 1000);
      await new Promise(resolve => { drained = resolve; });
    }
    return !signal.aborted;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    stop();
  }
}
