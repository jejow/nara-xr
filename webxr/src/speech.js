import { playStreamSpeech } from "./stream-speech.js";
import { canStreamVoice, castRecording } from "./voice-cast.js";

let context;
let cancelPlayback;
let syncVoicePosition;
let generation = 0;
const recordedAudio = new Map();
const audioCache = new Map();

export function audioUnlock() {
  const WebAudio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!WebAudio) return null;
  if (!context || context.state === "closed") context = new WebAudio();
  if (context.state !== "running") context.resume().catch(() => {});
  return context;
}

export function stopVoice() {
  generation++;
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

async function playRecording(path, getPosition, turn, onStart) {
  const audio = audioUnlock();
  if (!audio || turn !== generation) return false;
  let decoded = audioCache.get(path);
  if (!decoded) {
    decoded = await audio.decodeAudioData((await recording(path)).slice(0));
    audioCache.set(path, decoded);
    if (audioCache.size > 14) audioCache.delete(audioCache.keys().next().value);
  }
  if (turn !== generation || audio.state === "closed") return false;
  return new Promise(resolve => {
    const source = audio.createBufferSource();
    const output = voiceOutput(audio, getPosition);
    source.buffer = decoded;
    source.connect(output.input);
    const finish = (completed) => {
      clearTimeout(timer);
      if (cancelPlayback === cancel) cancelPlayback = null;
      source.onended = null;
      if (!completed) {
        try { source.stop(); } catch {}
      }
      source.disconnect();
      output.disconnect();
      resolve(completed);
    };
    const cancel = () => finish(false);
    const timer = setTimeout(cancel, (decoded.duration + 2) * 1000);
    cancelPlayback = cancel;
    source.onended = () => finish(true);
    try {
      source.start();
      onStart?.();
    } catch {
      cancel();
    }
  });
}

function recording(path) {
  if (!recordedAudio.has(path)) {
    const promise = fetch(path, { priority: "low" }).then(response => {
      if (!response.ok) throw new Error("recording");
      return response.arrayBuffer();
    }).catch(error => { recordedAudio.delete(path); throw error; });
    recordedAudio.set(path, promise);
    if (recordedAudio.size > 9) recordedAudio.delete(recordedAudio.keys().next().value);
  }
  return recordedAudio.get(path);
}

export function prepareLine(line) {
  const clip = castRecording(line);
  if (clip) recording(clip.path).catch(() => {});
}

export async function speak(line, getPosition, { allowCloud = true, onStart } = {}) {
  stopVoice();
  const turn = generation;
  if (canStreamVoice(line, allowCloud)) {
    const audio = audioUnlock();
    if (audio) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      cancelPlayback = cancel;
      const output = voiceOutput(audio, getPosition);
      let started = false;
      try {
        const heard = await playStreamSpeech(line, line.language, audio, output.input, controller, () => {
          started = true;
          onStart?.("vox");
        });
        if (heard) return true;
      } catch {} finally {
        if (cancelPlayback === cancel) cancelPlayback = null;
        output.disconnect();
      }
      // Keep the same voice on replay and avoid starting another clip mid-sentence.
      if (turn !== generation || started) return false;
    }
  }
  const clip = castRecording(line);
  if (!clip || turn !== generation) return false;
  try {
    return await playRecording(clip.path, getPosition, turn, () => onStart?.(clip.source));
  } catch { return false; }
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
