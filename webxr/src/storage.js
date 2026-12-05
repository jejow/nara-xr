import { normalizeQuestionModel } from "./api.js";

const storageKey = "nara.webxr.settings.v1";
const defaults = { room: "university", language: "id", minutes: 3, audio: true, syncDialogue: true,
  speechStyle: "casual", preloadMic: true, view: "presenter", topic: "", summary: "", quality: "balanced",
  questionModel: normalizeQuestionModel() };
let opened;

export function loadSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey)) || {};
    const settings = { ...defaults, ...parsed };
    if (!["university", "if110", "oxford"].includes(settings.room)) settings.room = defaults.room;
    if (typeof parsed.preloadVoice === "boolean" && !Object.hasOwn(parsed, "preloadMic")) settings.preloadMic = parsed.preloadVoice;
    delete settings.mode;
    delete settings.voiceSource;
    delete settings.preloadVoice;
    if (!["presenter", "screen", "overview"].includes(settings.view)) settings.view = defaults.view;
    if (!["formal", "casual"].includes(settings.speechStyle)) settings.speechStyle = defaults.speechStyle;
    settings.questionModel = normalizeQuestionModel(settings.questionModel);
    return settings;
  } catch {
    return { ...defaults };
  }
}

export function saveSettings(value) {
  try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
}

function openDatabase() {
  return opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("nara-webxr", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("local");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, run) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("local", mode);
    const operation = run(tx.objectStore("local"));
    tx.oncomplete = () => resolve(operation.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const readLocal = (id) => transaction("readonly", (store) => store.get(id));
export const writeLocal = (id, value) => transaction("readwrite", (store) => store.put(value, id));
export const removeLocal = (id) => transaction("readwrite", (store) => store.delete(id));
