import { playElevenSpeech } from "./eleven-speech.js";

let context;
let cancelPlayback;
let generation = 0;
let ttsWorker;
let ttsBoot;
let modelWarm;
let webVoiceList = [];
const voiceRequests = new Map();
const recordedAudio = new Map();
const synthesizedAudio = new Map();
const audioCache = new Map();
const failedCloudLines = new WeakSet();

function refreshVoices() {
  webVoiceList = globalThis.speechSynthesis?.getVoices() || [];
}
refreshVoices();
globalThis.speechSynthesis?.addEventListener("voiceschanged", refreshVoices);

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

function voiceOutput(audio, pan) {
  const gain = audio.createGain();
  gain.gain.value = .85;
  const stereo = audio.createStereoPanner?.();
  if (stereo) {
    stereo.pan.value = Math.max(-.85, Math.min(.85, pan || 0));
    gain.connect(stereo).connect(audio.destination);
  } else gain.connect(audio.destination);
  return {
    input: gain,
    disconnect() {
      gain.disconnect();
      stereo?.disconnect();
    }
  };
}

const voiceRate = profile => Math.max(.9, Math.min(1.08, profile?.voiceRate || 1));

async function sound(key, bufferProvider, pan, turn, onStart, rate = 1) {
  const audio = audioUnlock();
  if (!audio || turn !== generation) return false;
  let decoded = key && audioCache.get(key);
  if (!decoded) {
    decoded = await audio.decodeAudioData(await bufferProvider());
    if (key) {
      audioCache.set(key, decoded);
      if (audioCache.size > 14) audioCache.delete(audioCache.keys().next().value);
    }
  }
  if (turn !== generation || audio.state === "closed") return false;
  return new Promise(resolve => {
    const source = audio.createBufferSource();
    const output = voiceOutput(audio, pan);
    source.buffer = decoded;
    source.playbackRate.value = rate;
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
    const timer = setTimeout(cancel, (decoded.duration / rate + 2) * 1000);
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

function browserVoice(text, lang, profile, turn, onStart) {
  const synthesis = globalThis.speechSynthesis;
  const local = webVoiceList.filter(voice => voice.localService && voice.lang.toLowerCase().startsWith(lang));
  if (!synthesis || !globalThis.SpeechSynthesisUtterance || !local.length || turn !== generation) return Promise.resolve(false);
  return new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = local[(profile?.portrait || 0) % local.length];
    utterance.lang = lang === "id" ? "id-ID" : "en-US";
    utterance.rate = voiceRate(profile);
    let timer;
    const finish = (completed) => {
      clearTimeout(timer);
      if (cancelPlayback === cancel) cancelPlayback = null;
      utterance.onstart = utterance.onend = utterance.onerror = null;
      resolve(completed);
    };
    const cancel = () => {
      finish(false);
      synthesis.cancel();
    };
    // Some headset browsers accept speak() without ever starting an utterance.
    timer = setTimeout(cancel, 1800);
    cancelPlayback = cancel;
    utterance.onstart = () => {
      clearTimeout(timer);
      timer = setTimeout(cancel, 42000);
      onStart?.();
    };
    utterance.onend = () => finish(true);
    utterance.onerror = () => finish(false);
    try { synthesis.speak(utterance); } catch { cancel(); }
  });
}

function piperVoiceId(lang, profile) {
  if (lang === "id") return "id_ID-news_tts-medium";
  return profile?.gender === "male" ? "en_US-ryan-low" : "en_US-amy-low";
}

function resetTts(reason) {
  ttsWorker?.terminate();
  ttsWorker = ttsBoot = modelWarm = undefined;
  for (const request of voiceRequests.values()) {
    clearTimeout(request.timer);
    request.reject(new Error(reason));
  }
  voiceRequests.clear();
}

function prepareTts() {
  return ttsBoot ??= import("./speech-voice.js?worker").then(({ default: WorkerModule }) => {
    const worker = ttsWorker = new WorkerModule({ name: "nara-local-voice" });
    worker.addEventListener("message", ({ data }) => {
      const request = voiceRequests.get(data.id);
      if (!request) return;
      if (data.status === "progress") { request.progress?.(data); return; }
      voiceRequests.delete(data.id);
      clearTimeout(request.timer);
      if (data.status === "done") request.resolve(data.audio);
      else request.reject(new Error("voice"));
    });
    worker.addEventListener("error", () => {
      if (ttsWorker === worker) resetTts("voice-worker");
    });
    return worker;
  }).catch(error => { ttsBoot = undefined; throw error; });
}

function synthesize(text, voice, progress, warm = false) {
  return prepareTts().then(worker => new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => resetTts("voice-timeout"), 90000);
    voiceRequests.set(id, { progress, resolve, reject, timer });
    worker.postMessage({ id, text, voice, warm });
  }));
}

function hasBrowserVoice(language) {
  return webVoiceList.some(voice => voice.localService && voice.lang.toLowerCase().startsWith(language));
}

export function prepareVoice(language, profile, progress) {
  if (hasBrowserVoice(language)) return Promise.resolve();
  const voice = piperVoiceId(language, profile);
  if (modelWarm?.voice === voice) return modelWarm.promise;
  const promise = synthesize("", voice, progress, true).catch(error => {
    if (modelWarm?.promise === promise) modelWarm = undefined;
    throw error;
  });
  modelWarm = { voice, promise };
  return promise;
}

function clipPath(profile, soundName, language) {
  return "/media/voices/" + profile.id + "/" + soundName + "_" + language + ".ogg";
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

export function prepareRecordings(picks, language) {
  const [first, second] = picks;
  if (first) recording(clipPath(first.profile, "question_1", language)).catch(() => {});
  if (second) for (const key of ["question_2", "feedback"]) {
    recording(clipPath(second.profile, key, language)).catch(() => {});
  }
}

function voiceAudio(line, language, progress) {
  const voice = piperVoiceId(language, line.profile);
  const key = voice + "\n" + line.text;
  if (!synthesizedAudio.has(key)) {
    const promise = synthesize(line.text, voice, progress).catch(error => {
      synthesizedAudio.delete(key);
      throw error;
    });
    synthesizedAudio.set(key, promise);
    if (synthesizedAudio.size > 5) synthesizedAudio.delete(synthesizedAudio.keys().next().value);
  }
  return synthesizedAudio.get(key);
}

export function prepareLine(line, language, allowCloud = true) {
  if ((!allowCloud || !line.speech) && line.text && !hasBrowserVoice(language)) voiceAudio(line, language).catch(() => {});
}

export async function speak(line, language, pan, { allowCloud = true, progress, onStart } = {}) {
  stopVoice();
  const turn = generation;
  if (allowCloud && line.speech && typeof line.speech === "object" && !failedCloudLines.has(line.speech)) {
    const audio = audioUnlock();
    if (audio) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      cancelPlayback = cancel;
      const output = voiceOutput(audio, pan);
      let started = false;
      try {
        const heard = await playElevenSpeech(line, language, audio, output.input, controller, () => {
          started = true;
          onStart?.("cloud");
        });
        if (heard) return true;
      } catch {} finally {
        if (cancelPlayback === cancel) cancelPlayback = null;
        output.disconnect();
      }
      if (turn !== generation) return false;
      failedCloudLines.add(line.speech);
      // Replaying a cut-off cloud line uses local speech without repeating it mid-sentence.
      if (started) return false;
    }
  }
  if (line.voice && line.profile) {
    const path = clipPath(line.profile, line.voice, language);
    try {
      if (await sound(path, async () => (await recording(path)).slice(0), pan, turn, () => onStart?.("recorded"))) return true;
    } catch {}
  }
  const startLocal = () => onStart?.("local");
  if (await browserVoice(line.text, language, line.profile, turn, startLocal)) return true;
  if (turn !== generation) return false;
  try {
    progress?.();
    const voice = await voiceAudio(line, language, progress);
    return await sound(null, () => voice.arrayBuffer(), pan, turn, startLocal, voiceRate(line.profile));
  } catch {
    return false;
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
