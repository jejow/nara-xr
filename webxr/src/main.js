import "./style.css";
import "./companion.css";
import { layout } from "./layout.js";
import { copy } from "./copy.js";
import { questionModels } from "./api.js";
import { loadSettings, saveSettings, readLocal, writeLocal, removeLocal } from "./storage.js";
import { sampleDeck, importDeck } from "./deck.js";
import { PracticeSession } from "./session.js";
import { audioUnlock, speak, stopVoice, updateVoicePosition, prepareLine, Microphone } from "./speech.js";
import { canStreamVoice } from "./voice-cast.js";
import { CompanionError } from "./companion-client.js";
import { companionCopy, companionMessage } from "./companion-copy.js";
import { mountPresenterCompanion, presenterDialog } from "./companion-presenter.js";

const app = document.querySelector("#app");
const pageTitle = document.title;
app.innerHTML = layout + presenterDialog;
const $ = (key) => document.getElementById(key);
const settings = loadSettings();
const t = () => copy[settings.language] || copy.id;
let deck = sampleDeck, pageIndex = 0, viewer, roster = [], profiles = [], importSerial = 0, roomSerial = 0;
let ready = false, xrAvailable = false, recording = false, micPending = false, recordingSlide = null;
let inXR = false, translateDevices;
let sessionMessage = "", roomMessage = "";
let sharedAI = false, checkingAI = true;
let voiceProvider = "";
let microphoneState = "micIdle", microphonePercent = 0;
let micWarmScheduled = false;
let speaking = null, spokenLine = null, lastLine = null, voiceSerial = 0;
let openingPlayback = null;
let deckProgress = "", deckError = "", imageUrls = [];

const microphone = new Microphone(event => {
  microphonePercent = event.percent || 0;
  if (micPending) sessionMessage = t().loadingMic + (microphonePercent ? " · " + microphonePercent + "%" : "");
  paintMessages();
});

const session = new PracticeSession({
  report: refresh, play: playLine, stop: interruptVoice,
  prepare: (line, signal) => settings.audio ? prepareLine(line, signal) : undefined,
  syncVoice: () => settings.audio && settings.syncDialogue && Boolean(voiceProvider),
  finish: () => writeLocal("lastPractice", { date: Date.now(), deck: deck.title, room: settings.room,
    time: session.duration - session.remaining, turns: session.turns, feedback: session.feedback }).catch(() => {})
});

function applyCopy() {
  document.documentElement.lang = settings.language;
  for (const node of app.querySelectorAll("[data-copy]")) node.textContent = t()[node.dataset.copy];
  translateDevices?.();
  $("topic").placeholder = t().topicHint;
  $("summary").placeholder = t().summaryHint;
  $("prev").setAttribute("aria-label", t().previous);
  $("next").setAttribute("aria-label", t().following);
  $("xr-note").textContent = xrAvailable ? "" : t().xrUnavailable;
  $("enter-vr").title = xrAvailable ? "" : t().xrUnavailable;
  $("help-button").setAttribute("aria-label", t().helpButton);
  $("camera-controls").setAttribute("aria-label", t().cameraView);
  paintViewControls();
  for (const button of app.querySelectorAll("[data-room]")) button.setAttribute("aria-pressed", String(settings.room === button.dataset.room));
  refresh();
}

const clock = seconds => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

function paintViewControls() {
  for (const button of app.querySelectorAll("[data-view]")) {
    button.setAttribute("aria-pressed", String(button.dataset.view === settings.view));
  }
  const expanded = document.fullscreenElement === $("stage");
  $("fullscreen").hidden = !document.fullscreenEnabled;
  $("fullscreen").setAttribute("aria-pressed", String(expanded));
  $("fullscreen-text").textContent = expanded ? t().exitFullscreen : t().fullscreen;
}

function paintReadiness() {
  const labels = t();
  const mode = labels[sharedAI ? "aiReady" : checkingAI ? "availableCheck" : "aiUnavailable"];
  const voice = labels[!settings.audio ? "voiceOff" : voiceProvider === "eleven" ? "voiceEleven" :
    voiceProvider === "vibi" ? "voiceVibi" : voiceProvider ? "voiceVox" :
    checkingAI ? "voiceCheck" : "voiceUnavailable"];
  if ($("mode-text").textContent !== mode) $("mode-text").textContent = mode;
  if ($("voice-state").textContent !== voice) $("voice-state").textContent = voice;
  $("ai-badge").dataset.state = sharedAI ? "ready" : checkingAI ? "loading" : "idle";
  $("voice-badge").dataset.state = settings.audio && voiceProvider ? "ready" : "idle";
  $("service-state").textContent = labels[sharedAI ? "serviceReady" : checkingAI ? "availableCheck" : "aiUnavailable"];
}

async function preloadMicrophone() {
  if (microphoneState === "loadingMic" || microphoneState === "modelReady") return;
  microphonePercent = 0;
  microphoneState = "loadingMic";
  paintMessages();
  try {
    await microphone.warm();
    microphoneState = "modelReady";
  } catch {
    microphoneState = "micError";
  }
  paintMessages();
}

function scheduleMicrophone() {
  if (micWarmScheduled || !settings.preloadMic || !ready) return;
  micWarmScheduled = true;
  setTimeout(() => {
    micWarmScheduled = false;
    if (settings.preloadMic && ready) preloadMicrophone();
  }, 170);
}

async function checkAI() {
  try {
    const response = await fetch("/api/availability", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const availability = await response.json();
      sharedAI = availability.managed === true;
      voiceProvider = availability.elevenLabs === true ? "eleven" : availability.vibi === true ? "vibi" :
        availability.voxCpm === true ? "vox" : "";
      if (voiceProvider === "eleven") session.estimates.voice = 2000;
      else if (voiceProvider === "vibi") session.estimates.voice = 13000;
    }
  } catch {}
  checkingAI = false;
  applyCopy();
}

function layoutInfo() {
  if (deckError || deckProgress) return deckError || deckProgress;
  if (deck === sampleDeck) return t().formats;
  const parts = [];
  if (deck.layout === "basic") parts.push(t().drawn);
  if (deck.layout === "text") parts.push(t().old);
  if (deck.actual > deck.pages.length) parts.push(t().deckTrimmed);
  if (!parts.length && deck.pages.every(page => !page.text)) parts.push(t().slideOcr);
  return parts.join(" ");
}

function modelNotice() {
  const model = session.caption?.fallbackModel || session.feedback?.fallbackModel;
  return model ? t().modelFallback.replace("{model}", model) : "";
}

function paintMessages() {
  const parts = [sessionMessage, t()[session.notice], modelNotice(), roomMessage].filter(Boolean);
  $("session-message").hidden = !parts.length;
  $("session-message").textContent = parts.join(" ");
  const micText = t()[microphoneState] + (microphoneState === "loadingMic" && microphonePercent ? " · " + microphonePercent + "%" : "");
  if ($("mic-settings").textContent !== micText) $("mic-settings").textContent = micText;
  $("prepare-mic").disabled = microphoneState === "loadingMic" || microphoneState === "modelReady";
  $("deck-note").textContent = layoutInfo();
}

function dialogueWait() {
  const status = session.waitStatus(voiceProvider && settings.audio && settings.syncDialogue);
  if (!status) return "";
  const labels = t();
  const stage = labels[status.stage === "voice" ? "voiceLoading" :
    status.kind === "feedback" ? "feedbackLoading" : "thinkingDetail"];
  return stage + " · " + (status.seconds ? labels.waitEstimate.replace("{seconds}", status.seconds) : labels.waitLonger);
}

function phaseView() {
  const labels = t();
  const phase = session.phase;
  const presenting = phase === "presenting";
  const answering = phase === "answer";
  const retrying = phase === "retry";
  const timeUp = answering && session.remaining === 0 ? labels.answerTimeUp : "";
  const primary = { setup: labels.start, presenting: session.canAsk() ? labels.endTalk : labels.seeFeedback, invite: labels.grant,
    thinking: session.readyLine ? labels.showText : "", retry: labels.retryAction,
    answer: $("draft").value.trim() ? labels.send : "", done: labels.again }[phase];
  const who = phase === "invite" && session.floor?.profile.label;
  const detail = who ? (settings.language === "id" ? who + " ingin bertanya." : who + " has a question.") : {
    setup: labels.readyDetail, presenting: labels.presentingDetail, answer: timeUp
  }[phase] || "";
  const feedback = phase === "done" && session.feedback;
  const line = (spokenLine?.opening ? session.caption : null) || spokenLine || session.caption || feedback;
  const wait = dialogueWait();
  const modelStatus = modelNotice();
  return {
    room: labels[settings.room], title: phase === "thinking" && session.floorKind === "feedback" ? labels.feedback : labels[phase],
    detail, wait, caption: line?.text, line, review: feedback?.review, modelStatus,
    primary: ready ? primary : "", canType: presenting || answering, canPause: presenting,
    canSkip: answering || (retrying && !session.discussing), canEndQuestions: session.discussing,
    skipLabel: labels[retrying ? "finishPractice" : "skip"],
    canReplay: settings.audio && canStreamVoice(lastLine) && (answering || phase === "done"), micActive: recording,
    busy: recording || micPending || (phase === "setup" && Boolean(deckProgress)),
    micLabel: micPending ? labels.waitMic : recording ? labels.stopMic : labels.mic, pauseLabel: session.paused ? labels.resume : labels.pause,
    clock: clock(phase === "setup" ? settings.minutes * 60 : session.remaining),
    slide: labels.slide + " " + (pageIndex + 1) + "/" + deck.pages.length,
    labels, draft: $("draft").value, audio: settings.audio,
    speechStyle: phase === "setup" || presenting ? labels[settings.speechStyle === "formal" ? "speechFormal" : "speechCasual"] : "",
    help: deckProgress || wait || (inXR && timeUp) || sessionMessage || labels[session.notice] || modelStatus
  };
}

function refresh() {
  const phase = session.phase;
  const view = phaseView();
  $("setup").hidden = phase !== "setup";
  $("enter-vr").disabled = !xrAvailable || !ready;
  $("room-tag").textContent = view.room;
  paintReadiness();
  $("count-tag").textContent = roster.length ? roster.length + " " + t().count : "";
  $("phase-title").textContent = view.title;
  $("session").dataset.phase = phase;
  $("timer").textContent = view.clock;
  $("time-bar").hidden = phase !== "presenting" && !session.discussing;
  $("time-bar").max = session.duration || settings.minutes * 60;
  $("time-bar").value = session.remaining;
  $("phase-note").hidden = !view.detail || phase === "done";
  $("phase-note").textContent = view.detail;
  $("dialog-wait").hidden = !view.wait;
  $("dialog-wait").textContent = view.wait;
  const line = phase === "done" ? session.feedback : view.line;
  $("session-caption").hidden = !line;
  $("speaker-name").textContent = phase === "done" ? t().feedback : line?.profile?.label || "";
  $("speech-text").textContent = line?.text || "";
  $("primary").hidden = !view.primary || phase === "answer";
  $("primary").textContent = view.primary || "";
  $("primary").disabled = (phase === "setup" && (!ready || !roster.length)) || view.busy;
  $("write-form").hidden = !view.canType;
  $("draft").placeholder = phase === "answer" ? t().typeAnswer : t().typePresentation;
  $("send").textContent = phase === "answer" ? t().send : t().addNote;
  $("send").disabled = !$("draft").value.trim() || view.busy;
  $("mic").textContent = view.micLabel;
  $("mic").hidden = !view.canType;
  $("mic").disabled = micPending;
  $("mic").classList.toggle("recording", recording);
  $("pause").hidden = !view.canPause;
  $("pause").textContent = view.pauseLabel;
  $("replay").hidden = !view.canReplay;
  $("skip").hidden = !view.canSkip;
  $("skip").textContent = view.skipLabel;
  $("skip").disabled = view.busy;
  $("end-questions").hidden = !view.canEndQuestions;
  $("end-questions").disabled = view.busy;
  $("pick-deck").disabled = phase !== "setup" || Boolean(deckProgress);
  $("use-sample").hidden = deck === sampleDeck || phase !== "setup" || Boolean(deckProgress);
  $("prev").disabled = pageIndex === 0;
  $("next").disabled = pageIndex === deck.pages.length - 1;
  paintMessages();
  renderReview(view.review);
  renderHistory();
  viewer?.setDialogue({ raised: session.discussing && ["invite", "thinking"].includes(phase) ? session.floor?.seat : null,
    speaking, speaker: view.line?.seat ?? null, caption: view.line?.text || (phase === "invite" ? view.detail : "") }, view);
}

function renderReview(review) {
  $("presentation-review").hidden = !review;
  if (!review) {
    if ($("review-body").firstChild) $("review-body").replaceChildren();
    return;
  }
  const labels = t();
  const sections = [];
  const element = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  if (review.strengths.length) {
    const strengths = element("ul");
    strengths.append(...review.strengths.map(item => element("li", item)));
    sections.push(element("h4", labels.reviewStrengths), strengths);
  }
  const improvements = element("ol", null, "review-improvements");
  improvements.append(...review.improvements.map(({ title, evidence, action }) => {
    const item = element("li");
    item.append(element("h5", title), element("p", evidence, "review-evidence"), element("p", action));
    return item;
  }));
  sections.push(element("h4", labels.reviewImprovements), improvements);
  if (review.nextPractice) sections.push(element("h4", labels.reviewPractice), element("p", review.nextPractice));
  $("review-body").replaceChildren(...sections);
}

function renderHistory() {
  $("history").hidden = session.phase !== "done" || !session.turns.length;
  if ($("history").hidden) return;
  const rows = session.turns.map(turn => {
    const li = document.createElement("li");
    const label = document.createElement("b");
    label.textContent = turn.line.profile?.label || t().question;
    const prompt = document.createElement("p");
    prompt.textContent = turn.line.text;
    const answer = document.createElement("p");
    answer.className = "subtle";
    answer.textContent = turn.answer || t().skipped;
    li.append(label, prompt, answer);
    return li;
  });
  $("history").replaceChildren(...rows);
}

function pageTiles() {
  imageUrls.forEach(url => URL.revokeObjectURL(url));
  imageUrls = [];
  const first = Math.min(Math.max(pageIndex - 1, 0), Math.max(0, deck.pages.length - 3));
  $("thumbnails").replaceChildren(...deck.pages.slice(first, first + 3).map((page, offset) => {
    const i = offset + first;
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "tile";
    tile.setAttribute("aria-current", i === pageIndex ? "page" : "false");
    tile.setAttribute("aria-label", t().slide + " " + (i + 1));
    const img = document.createElement("img");
    img.alt = "";
    if (page.blob) {
      img.src = URL.createObjectURL(page.blob);
      imageUrls.push(img.src);
    } else img.src = page.src;
    const label = document.createElement("span");
    label.textContent = String(i + 1).padStart(2, "0");
    tile.append(img, label);
    tile.onclick = () => moveSlide(i);
    return tile;
  }));
}

function savePresentationDraft() {
  if (!session.addNotes($("draft").value)) return false;
  $("draft").value = "";
  return true;
}

function moveSlide(index, force = false) {
  const target = Math.min(deck.pages.length - 1, Math.max(0, index));
  if (pageIndex === target && !force) return;
  if (pageIndex !== target) savePresentationDraft();
  pageIndex = target;
  $("page-count").textContent = (pageIndex + 1) + " / " + deck.pages.length;
  $("deck-filename").textContent = deck.title;
  viewer?.setSlide(deck.pages[pageIndex]);
  session.recordPage(pageIndex);
  pageTiles();
  refresh();
}

async function loadRoom() {
  const serial = ++roomSerial;
  ready = false;
  roomMessage = "";
  roster = [];
  $("stage-loading").hidden = false;
  $("load-progress").textContent = "";
  refresh();
  try {
    if (!viewer) await bootRenderer();
    const result = await viewer.load(settings.room, profiles, (loaded, count) => {
      if (serial === roomSerial) $("load-progress").textContent = loaded + " / " + count;
    });
    if (serial !== roomSerial || !result) return;
    roster = viewer.audience.people.flatMap((person, seat) => person ? [{ profile: person.profile, seat }] : []);
    ready = true;
    scheduleMicrophone();
    if (result.failed.length || !viewer.audience.motions) roomMessage = t().partialRoom;
  } catch (error) {
    console.error(error);
    if (serial === roomSerial) roomMessage = t().badRoom;
  } finally {
    if (serial === roomSerial) {
      $("stage-loading").hidden = true;
      refresh();
    }
  }
}

let rendererBoot;
function bootRenderer() {
  return rendererBoot ??= import("./classroom.js").then(({ Classroom }) => {
    viewer = new Classroom($("viewport"), $("bubble"), action, updateVoicePosition);
    viewer.setQuality(settings.quality);
    viewer.positionPose(settings.view);
    viewer.setSlide(deck.pages[pageIndex]);
  });
}

function interruptVoice() {
  voiceSerial++;
  stopVoice();
  openingPlayback = null;
  speaking = null;
  spokenLine = null;
  document.title = pageTitle;
}

async function playLine(line) {
  if (!line?.opening) {
    lastLine = line;
    if (openingPlayback) {
      const queuedAt = voiceSerial;
      await openingPlayback;
      if (queuedAt !== voiceSerial) return;
    }
  }
  if (!settings.audio || !line?.text) { refresh(); return; }
  interruptVoice();
  const id = voiceSerial;
  const streaming = canStreamVoice(line);
  sessionMessage = streaming && !session.waiting ? t().voiceLoading : "";
  if (!line.opening) spokenLine = line;
  refresh();
  const position = viewer && line.seat != null ? () => viewer.voicePosition(line.seat) : undefined;
  const heard = await speak(line, position, () => {
    if (id !== voiceSerial) return;
    speaking = line.seat ?? null;
    spokenLine = line;
    if (line.speech?.provider === "eleven") document.title = pageTitle + " · elevenlabs.io";
    sessionMessage = "";
    refresh();
  });
  if (id !== voiceSerial) return;
  speaking = null;
  spokenLine = null;
  document.title = pageTitle;
  sessionMessage = heard || line.opening ? "" : t()[streaming ? "voiceError" : "voiceCaption"];
  refresh();
}

async function micAction() {
  if (!["presenting", "answer"].includes(session.phase) || micPending) return;
  if (recording) {
    const slide = recordingSlide;
    recordingSlide = null;
    recording = false;
    micPending = true;
    sessionMessage = t().waitMic;
    refresh();
    try {
      const transcript = await microphone.finish(settings.language);
      if (slide !== null && slide !== session.activePage && session.addNotes(transcript, slide)) sessionMessage = t().noteSaved;
      else {
        $("draft").value = [$("draft").value, transcript].filter(Boolean).join(" ").slice(0, 1900);
        sessionMessage = transcript ? "" : t().noSpeech;
      }
    } catch { sessionMessage = t().micError; }
    micPending = false;
    refresh();
    return;
  }
  micPending = true;
  interruptVoice();
  audioUnlock();
  refresh();
  try {
    await microphone.start(micAction);
    recordingSlide = session.phase === "presenting" ? session.activePage : null;
    recording = true;
    sessionMessage = t().listening;
  } catch { sessionMessage = t().micError; }
  micPending = false;
  refresh();
}

async function submit(skip) {
  if (micPending || recording) return;
  if (skip && session.phase === "retry" && !session.discussing) return session.finishSession();
  const draft = $("draft").value.trim();
  if (session.phase === "answer" && (draft || skip)) {
    $("draft").value = "";
    sessionMessage = "";
    lastLine = null;
    session.answer(draft, skip);
  } else if (!skip && savePresentationDraft()) sessionMessage = t().noteSaved;
}

async function primary() {
  if (micPending || recording || deckProgress) return;
  audioUnlock();
  if (session.phase === "setup" && ready && roster.length) {
    const { shuffle } = await import("./audience.js");
    if (session.phase !== "setup") return;
    lastLine = null;
    sessionMessage = "";
    $("draft").value = "";
    session.start(pageIndex, shuffle(roster), settings, deck);
  } else if (session.phase === "presenting") {
    savePresentationDraft();
    $("draft").value = "";
    sessionMessage = "";
    return session.invite();
  } else if (session.phase === "invite") {
    if (settings.audio && voiceProvider === "vox" && session.floorKind === "question") {
      const language = session.language;
      openingPlayback = playLine({ ...session.floor, language, text: copy[language].audienceOpening, opening: true });
    }
    return session.reveal();
  } else if (session.phase === "thinking") session.showText();
  else if (session.phase === "retry") return session.retry();
  else if (session.phase === "answer") return submit(false);
  else if (session.phase === "done") {
    interruptVoice();
    lastLine = null;
    sessionMessage = "";
    session.reset();
  }
}

async function action(key) {
  if (key.startsWith("character:")) $("draft").value = ($("draft").value + key.slice(10)).slice(0, 1900);
  else if (key === "delete") $("draft").value = $("draft").value.slice(0, -1);
  else if (key === "xrstart") { inXR = true; audioUnlock(); }
  else if (key === "xrend") {
    inXR = false;
    if (recording) return micAction();
  }
  else if (key === "prev" || key === "next") return moveSlide(pageIndex + (key === "next" ? 1 : -1));
  else if (key === "mic") return micAction();
  else if (key === "audio-toggle") {
    $("audio").checked = !settings.audio;
    $("audio").dispatchEvent(new Event("change"));
    if (settings.audio) audioUnlock();
  } else if (key === "speech-style") {
    $("speechStyle").value = settings.speechStyle === "formal" ? "casual" : "formal";
    $("speechStyle").dispatchEvent(new Event("change"));
    return;
  } else if (key === "pause") session.togglePause();
  else if (key === "replay" && lastLine && !recording && !micPending) {
    audioUnlock();
    return playLine(lastLine);
  } else if (key === "end-questions" && session.discussing && !recording && !micPending) {
    const draft = $("draft").value;
    $("draft").value = "";
    lastLine = null;
    sessionMessage = "";
    return session.review(draft);
  } else if (key === "send" || key === "skip") await submit(key === "skip");
  else if (key === "primary") await primary();
  refresh();
}

function bindSettings() {
  $("questionModel").replaceChildren(...questionModels.map(({ id, label }) => new Option(label, id)));
  for (const id of ["minutes", "language", "topic", "summary", "quality", "audio", "syncDialogue", "speechStyle", "questionModel", "preloadMic", "ocr"]) {
    const field = $(id);
    if (field.type === "checkbox") field.checked = Boolean(settings[id]);
    else field.value = settings[id] ?? "";
    field.addEventListener(field.tagName === "SELECT" || field.type === "checkbox" ? "change" : "input", () => {
      settings[id] = field.type === "checkbox" ? field.checked : id === "minutes" ? Number(field.value) : field.value;
      saveSettings(settings);
      if (id === "quality") viewer?.setQuality(settings.quality);
      if (id === "audio" && !settings.audio) {
        interruptVoice();
        sessionMessage = "";
      }
      if ((id === "syncDialogue" || id === "audio") && !settings[id]) session.showText();
      if ((id === "speechStyle" || id === "questionModel") && session.phase !== "setup") {
        session.context[id] = settings[id];
      }
      if (id === "language") { applyCopy(); pageTiles(); }
      else refresh();
      if (id === "preloadMic") scheduleMicrophone();
    });
  }
  $("prepare-mic").onclick = preloadMicrophone;
}

async function loadDeck(source, signal) {
  const remote = typeof source === "function";
  const language = settings.language;
  const companion = companionCopy(language);
  const id = ++importSerial;
  deckError = "";
  deckProgress = (remote ? companion.incoming : t().importing) + "…";
  refresh();
  try {
    const file = remote ? await source((bytes, total) => {
      deckProgress = companion.incoming + " " + Math.round(bytes / total * 100) + "%";
      refresh();
    }) : source;
    signal?.throwIfAborted();
    const data = await importDeck(file, (number, limit) => {
      if (id !== importSerial || signal?.aborted) return;
      deckProgress = t().importing + " " + number + " / " + limit;
      refresh();
    }, language, settings.ocr);
    signal?.throwIfAborted();
    if (id !== importSerial) return;
    deck = data;
    deckProgress = "";
    writeLocal("deck", data).catch(() => {});
    moveSlide(0, true);
  } catch (error) {
    if (id === importSerial) {
      deckProgress = "";
      if (!signal?.aborted) deckError = error instanceof CompanionError ? companionMessage(error, companion) : error.message;
      refresh();
    }
    throw error;
  }
}

function companionActivity() {
  const phase = session.phase;
  return {
    phase, room: settings.room, xr: inXR, ready, mic: recording,
    loadingDeck: Boolean(deckProgress), paused: session.paused,
    slide: pageIndex + 1, total: deck.pages.length, title: deck.title,
    seconds: phase === "setup" ? settings.minutes * 60 : session.remaining,
    endAt: session.clockRunning ? Math.round(performance.timeOrigin + session.deadline) : null,
    speaker: spokenLine?.profile?.label || session.floor?.profile?.label || "",
    caption: spokenLine?.text || session.caption?.text || ""
  };
}

function bindDeck() {
  $("pick-deck").onclick = () => $("file").click();
  $("use-sample").onclick = () => {
    importSerial++;
    deck = sampleDeck;
    deckError = deckProgress = "";
    removeLocal("deck").catch(() => {});
    moveSlide(0, true);
  };
  $("file").onchange = () => {
    const file = $("file").files[0];
    $("file").value = "";
    if (file && session.phase === "setup" && !deckProgress) loadDeck(file).catch(() => {});
  };
}

function bindEvents() {
  bindSettings();
  bindDeck();
  for (const button of app.querySelectorAll("[data-room]")) button.onclick = () => {
    if (settings.room === button.dataset.room || session.phase !== "setup") return;
    settings.room = button.dataset.room;
    saveSettings(settings);
    applyCopy();
    loadRoom();
  };
  for (const button of app.querySelectorAll("[data-view]")) button.onclick = () => {
    settings.view = button.dataset.view;
    saveSettings(settings);
    viewer?.positionPose(settings.view);
    paintViewControls();
  };
  $("fullscreen").onclick = async () => {
    try {
      if (document.fullscreenElement === $("stage")) await document.exitFullscreen();
      else await $("stage").requestFullscreen();
    } catch {}
  };
  document.addEventListener("fullscreenchange", paintViewControls);
  for (const button of app.querySelectorAll("[data-dismiss]")) button.onclick = () => $(button.dataset.dismiss).close();
  $("settings-button").onclick = () => $("settings").showModal();
  $("help-button").onclick = () => $("help").showModal();
  $("enter-vr").onclick = async () => {
    if (!ready || !xrAvailable) return;
    audioUnlock();
    try { await viewer.enter(); } catch { sessionMessage = t().xrUnavailable; refresh(); }
  };
  for (const key of ["primary", "mic", "pause", "skip", "replay", "end-questions", "prev", "next"]) $(key).onclick = () => action(key);
  $("draft").oninput = refresh;
  $("write-form").onsubmit = event => { event.preventDefault(); action("send"); };
  addEventListener("keydown", event => {
    if (event.target.matches?.("input,textarea,select,button") || app.querySelector("dialog[open]")) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      action(event.key === "ArrowLeft" ? "prev" : "next");
    }
  });
}

async function initialize() {
  bindEvents();
  translateDevices = mountPresenterCompanion(app, {
    getLanguage: () => settings.language, getActivity: companionActivity,
    getPage: () => deck.pages[pageIndex], canReceive: () => session.phase === "setup" && !deckProgress,
    importFile: loadDeck
  });
  applyCopy();
  moveSlide(0, true);
  if (navigator.xr?.isSessionSupported) navigator.xr.isSessionSupported("immersive-vr").then(supported => {
    xrAvailable = supported;
    applyCopy();
  }).catch(() => {});
  checkAI();
  readLocal("deck").then(value => {
    if (value?.pages?.length && !importSerial) { deck = value; moveSlide(0, true); }
  }).catch(() => {});
  try {
    const [{ shuffle }, catalog] = await Promise.all([
      import("./audience.js"), fetch("/media/AvatarCatalog.json").then(response => response.json())
    ]);
    profiles = shuffle(catalog.entries).slice(0, 24);
    await loadRoom();
  } catch (error) {
    console.error(error);
    roomMessage = t().badRoom;
    $("stage-loading").hidden = true;
    refresh();
  }
  setInterval(() => {
    const before = session.remaining;
    session.tick();
    if (before !== session.remaining || (session.waiting && dialogueWait() !== $("dialog-wait").textContent)) refresh();
  }, 245);
}
initialize();
