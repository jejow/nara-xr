export async function playAudioFile(data, audio, output, signal, onStart) {
  const buffer = await audio.decodeAudioData(data);
  if (signal.aborted || !buffer.length) return false;
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(output);
  let cancel;
  try {
    return await new Promise(resolve => {
      cancel = () => {
        try { source.stop(); } catch {}
        resolve(false);
      };
      signal.addEventListener("abort", cancel, { once: true });
      source.onended = () => resolve(true);
      source.start();
      onStart?.();
    });
  } finally {
    signal.removeEventListener("abort", cancel);
    source.onended = null;
    source.disconnect();
  }
}
