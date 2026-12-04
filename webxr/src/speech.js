import { playStreamSpeech, prepareStreamSpeech } from "./stream-speech.js";
import { canStreamVoice, castOpening } from "./voice-cast.js";

let context;
let cancelPlayback;
let syncVoicePosition;

export function audioUnlock() {
  const WebAudio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!WebAudio) return null;
  if (!context || context.state === "closed") context = new WebAudio();
  if (context.state !== "running") context.resume().catch(() => {});
  return context;
}

export function stopVoice() {
  const cancel = cancelPlayback;
  cancelPlayback = null;
  cancel?.();
}

export function updateVoicePosition() {
  syncVoicePosition?.();
}

function voiceOutput(audio, getPosition) {
  const gain = audio.createGain();
  gain.gain.value = .85;
  const position = getPosition?.();
  const panner = position && audio.createPanner?.();
  let update;
  if (panner) {
    // Keep the AudioListener at its default pose and move the NPC in listener coordinates.
    panner.panningModel = "HRTF";
    panner.refDistance = 1.45;
    panner.rolloffFactor = .30;
    panner.positionX.value = position.x;
    panner.positionY.value = position.y;
    panner.positionZ.value = position.z;
    let { x, y, z } = position;
    update = () => {
      const point = getPosition();
      if (!point || Math.abs(point.x - x) + Math.abs(point.y - y) + Math.abs(point.z - z) < .003) return;
      ({ x, y, z } = point);
      const now = audio.currentTime;
      panner.positionX.setTargetAtTime(x, now, .025);
      panner.positionY.setTargetAtTime(y, now, .025);
      panner.positionZ.setTargetAtTime(z, now, .025);
    };
    syncVoicePosition = update;
    gain.connect(panner).connect(audio.destination);
  } else gain.connect(audio.destination);
  return {
    input: gain,
    disconnect() {
      if (syncVoicePosition === update) syncVoicePosition = undefined;
      gain.disconnect();
      panner?.disconnect();
    }
  };
}

export function prepareLine(line, signal) {
  return canStreamVoice(line) ? prepareStreamSpeech(line, signal) : undefined;
}

async function playOpening(path, audio, output, signal, onStart) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5500)]);
  const response = await fetch(path, { signal: deadline });
  if (!response.ok) return false;
  const buffer = await audio.decodeAudioData(await response.arrayBuffer());
  if (deadline.aborted) return false;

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
      deadline.addEventListener("abort", cancel, { once: true });
      source.onended = () => resolve(true);
      source.start();
      onStart?.();
    });
  } finally {
    deadline.removeEventListener("abort", cancel);
    source.onended = null;
    source.disconnect();
  }
}

export async function speak(line, getPosition, onStart) {
  stopVoice();
  const opening = line?.opening && castOpening(line.profile, line.language);
  if (!opening && !canStreamVoice(line)) return false;
  const audio = audioUnlock();
  if (!audio) return false;

  const controller = new AbortController();
  const cancel = () => controller.abort();
  cancelPlayback = cancel;
  const output = voiceOutput(audio, getPosition);
  try {
    if (opening) return await playOpening(opening, audio, output.input, controller.signal, onStart);
    return await playStreamSpeech(line, audio, output.input, controller, onStart);
  } catch { return false; } finally {
    if (cancelPlayback === cancel) cancelPlayback = null;
    output.disconnect();
  }
}

export class Microphone {
  constructor(report) {
    this.report = report;
    this.requests = new Map();
    this.serial = 0;
  }

  workerInstance() {
    if (!this.worker) {
      this.worker = new Worker("/speech-recognition.js", { type: "module", name: "nara-whisper" });
      this.worker.addEventListener("message", ({ data }) => {
        if (data.type === "loading") { this.report(data); return; }
        const request = this.requests.get(data.id);
        if (!request) return;
        this.requests.delete(data.id);
        clearTimeout(request.timer);
        if (data.type === "error") request.reject(new Error("transcription"));
        else request.resolve(data.text || "");
      });
      this.worker.addEventListener("error", () => this.resetWorker("speech-worker"));
    }
    return this.worker;
  }

  resetWorker(reason) {
    this.worker?.terminate();
    this.worker = null;
    this.loading = null;
    for (const request of this.requests.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(reason));
    }
    this.requests.clear();
  }

  request(samples, language) {
    return new Promise((resolve, reject) => {
      const worker = this.workerInstance();
      const id = ++this.serial;
      const timer = setTimeout(() => this.resetWorker("speech-timeout"), 140000);
      this.requests.set(id, { resolve, reject, timer });
      worker.postMessage({ id, samples, language }, samples ? [samples.buffer] : []);
    });
  }

  warm() {
    if (this.loading) return this.loading;
    const ready = this.request().catch(error => {
      if (this.loading === ready) this.loading = null;
      throw error;
    });
    return this.loading = ready;
  }

  async start(onLimit) {
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) throw new Error("unsupported");
    await this.release();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    try {
      const audio = audioUnlock();
      if (!audio) throw new Error("unsupported");
      const recorder = this.recorder = new MediaRecorder(this.stream);
      const chunks = [];
      recorder.addEventListener("dataavailable", ({ data }) => { if (data.size) chunks.push(data); });
      this.captured = new Promise((resolve, reject) => {
        recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: recorder.mimeType })), { once: true });
        recorder.addEventListener("error", () => reject(new Error("recording")), { once: true });
      });
      this.captured.catch(() => {});
      recorder.start();
      this.cutoff = setTimeout(onLimit, 60000);
      this.warm().catch(() => {});
    } catch (error) {
      await this.release();
      throw error;
    }
  }

  async release() {
    clearTimeout(this.cutoff);
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.recorder = null;
  }

  async finish(language) {
    const recording = this.captured;
    await this.release();
    const blob = await recording;
    if (!blob?.size) return "";
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    if (decoded.duration < .2) return "";
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const raw = (await offline.startRendering()).getChannelData(0);
    let rms = 0;
    for (let i = 0; i < raw.length; i += 4) rms += raw[i] * raw[i];
    if (Math.sqrt(4 * rms / raw.length) < .0022) return "";
    await this.warm();
    return this.request(raw, language);
  }
}
