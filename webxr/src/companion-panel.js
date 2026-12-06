import "./style.css";
import "./companion.css";
import { copy } from "./copy.js";
import { loadSettings } from "./storage.js";
import { CompanionLink, deviceName } from "./companion-client.js";
import { companionCopy, companionMessage, translateCompanion } from "./companion-copy.js";
import { deckAccept, pairCode } from "./companion-protocol.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const requestedLanguage = params.get("lang");
const language = ["id", "en"].includes(requestedLanguage) ? requestedLanguage : loadSettings().language;
const t = companionCopy(language);
const labels = copy[language] || copy.id;
document.documentElement.lang = language;
document.title = "NARA | " + t.panel;
translateCompanion(document, language);
$("join-code").value = pairCode(params.get("code")).slice(0, 8);
$("create-name").value = $("join-name").value = deviceName(language);
$("companion-file").accept = deckAccept;

let selection = "", connectionIssue = null, pairing = false, uploading = false;
let lastSent = null, fileIssue = "", notice = "", deviceSignature = "";
let imageKey = "", imageUrl = "", imageRequest = null;
const link = new CompanionLink("companion", {
  update: (state, error) => {
    connectionIssue = error;
    if (!link.identity) {
      selection = "";
      lastSent = null;
      fileIssue = "";
    }
    render();
  }
});

const devices = () => link.state?.devices || [];
const target = () => devices().find(device => device.id === selection && device.role === "presenter");

function showText(id, value) {
  const node = $(id);
  if (node.textContent !== value) node.textContent = value;
  return node;
}

function renderDevices() {
  const peers = [...devices()].sort((left, right) => Number(right.role === "presenter") - Number(left.role === "presenter") ||
    Number(right.online) - Number(left.online));
  if (!target()) selection = peers.find(peer => peer.role === "presenter")?.id || "";
  const signature = JSON.stringify([selection, uploading, peers.map(({ id, role, name, online, activity }) => [id, role, name, online, activity?.xr])]);
  if (signature === deviceSignature) return;
  deviceSignature = signature;
  const focused = document.activeElement?.dataset.target;
  const rows = peers.map(device => {
    const item = document.createElement("li");
    const row = document.createElement(device.role === "presenter" ? "button" : "div");
    row.className = "device-row";
    if (row.tagName === "BUTTON") {
      row.type = "button";
      row.dataset.target = device.id;
      row.disabled = uploading && device.id !== selection;
      row.setAttribute("aria-pressed", String(device.id === selection));
      row.onclick = () => {
        selection = device.id;
        lastSent = null;
        fileIssue = "";
        render();
      };
    }
    const name = document.createElement("strong");
    name.textContent = device.name;
    const role = document.createElement("small");
    role.textContent = device.id === link.identity?.id ? t.thisDevice :
      device.role === "presenter" && device.activity?.xr ? t.headset : t[device.role];
    const presence = document.createElement("span");
    presence.className = "device-presence";
    presence.dataset.state = device.online ? "ready" : "idle";
    presence.textContent = device.online ? t.online : t.offline;
    row.append(name, role, presence);
    item.append(row);
    return item;
  });
  $("companion-devices").replaceChildren(...rows);
  if (focused) rows.find(row => row.firstChild.dataset.target === focused)?.firstChild.focus();
}

function showPreview(device) {
  const key = device?.previewId ? device.id + ":" + device.previewId : "";
  if (key === imageKey) return;
  imageKey = key;
  imageRequest?.abort();
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = "";
  const image = $("companion-slide-image");
  image.hidden = true;
  image.removeAttribute("src");
  $("companion-no-slide").hidden = false;
  if (!key) return;
  const controller = new AbortController();
  imageRequest = controller;
  link.getPreview(device.id, device.previewId, controller.signal).then(blob => {
    if (controller.signal.aborted) return;
    imageUrl = URL.createObjectURL(blob);
    image.src = imageUrl;
    image.hidden = false;
    $("companion-no-slide").hidden = true;
  }).catch(() => {
    if (!controller.signal.aborted && imageKey === key) imageKey = "";
  });
}

function renderClock() {
  const device = target();
  const activity = device?.activity;
  const seconds = device?.online && !connectionIssue && activity?.endAt ?
    Math.max(0, Math.ceil((activity.endAt - Date.now()) / 1000)) : activity?.seconds;
  showText("companion-clock", Number.isInteger(seconds) ?
    Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "—");
}

function renderPresenter(device) {
  $("companion-empty").hidden = Boolean(device);
  $("companion-presenter").hidden = !device;
  showPreview(device);
  if (!device) return;
  const activity = device.activity;
  showText("companion-presenter-name", device.name);
  const mode = showText("companion-mode", device.online ? (activity?.xr ? t.headset : t.browser) : t.offline);
  mode.dataset.state = device.online && activity?.xr ? "ready" : "idle";
  showText("companion-deck-title", activity?.title || "");
  showText("companion-room", labels[activity?.room] || "—");
  showText("companion-phase", activity?.loadingDeck ? t.loading :
    activity?.paused ? t.paused : labels[activity?.phase] || "—");
  showText("companion-slide", activity?.slide && activity.total ? activity.slide + " / " + activity.total : "—");
  $("companion-slide-image").alt = activity?.slide ? t.slide + " " + activity.slide : t.slide;
  showText("companion-mic", activity ? activity.mic ? t.micOn : t.micOff : "");
  $("companion-caption").hidden = !activity?.caption;
  showText("companion-speaker", activity?.speaker || t.audience);
  showText("companion-dialogue", activity?.caption || "");
  renderClock();
  const transfer = device.transfer;
  if (lastSent?.target === device.id && lastSent.previous !== transfer?.id) lastSent = null;
  const justSent = lastSent?.target === device.id;
  const message = fileIssue || (uploading ? t.uploading :
    justSent ? lastSent.name + " · " + t.queued : transfer ?
      transfer.name + " · " + (t[transfer.state] || t.uploading) + (transfer.state === "failed" && transfer.error ? " " + transfer.error : "") : "");
  showText("companion-upload-status", message).hidden = !message;
  $("companion-send").disabled = uploading || !device.online || Boolean(connectionIssue) ||
    ["uploading", "loading"].includes(transfer?.state);
  $("companion-file").disabled = uploading || !device.online;
  $("companion-progress").hidden = !uploading;
}

function render() {
  const paired = Boolean(link.identity);
  $("companion-entry").hidden = paired;
  $("companion-session").hidden = !paired;
  for (const button of document.querySelectorAll("#companion-entry button")) button.disabled = pairing;
  const message = notice || (connectionIssue ? paired ? t.reconnecting : companionMessage(connectionIssue, t) : "");
  showText("companion-notice", message).hidden = !message;
  const indicator = showText("companion-connection", connectionIssue ? t.reconnecting : link.state ? t.joined : t.connecting);
  indicator.hidden = !paired;
  indicator.dataset.state = link.state && !connectionIssue ? "ready" : "loading";
  $("companion-leave").disabled = uploading;
  if (!paired) { showPreview(null); return; }
  showText("companion-code", link.identity.code);
  renderDevices();
  renderPresenter(target());
}

async function pair(event, action, name, code) {
  event.preventDefault();
  if (pairing) return;
  pairing = true;
  connectionIssue = null;
  notice = t.connecting;
  render();
  try {
    await link.connect(action, name, code);
    notice = "";
  } catch (error) {
    notice = companionMessage(error, t);
  } finally {
    pairing = false;
    render();
  }
}

$("companion-create").onsubmit = event => pair(event, "create", $("create-name").value);
$("companion-join").onsubmit = event => pair(event, "join", $("join-name").value, $("join-code").value);
$("companion-leave").onclick = async () => {
  notice = "";
  await link.leave();
};
$("companion-copy").onclick = async () => {
  const url = new URL("/companion.html", location.origin);
  url.searchParams.set("code", link.identity.code);
  url.searchParams.set("lang", language);
  try { await navigator.clipboard.writeText(url.href); notice = t.copied; }
  catch { notice = url.href; }
  render();
};
$("companion-file").onchange = () => { fileIssue = ""; render(); };
$("companion-upload").onsubmit = async event => {
  event.preventDefault();
  const device = target();
  const file = $("companion-file").files[0];
  if (uploading || !device?.online || !file) return;
  uploading = true;
  fileIssue = "";
  $("companion-progress").value = 0;
  render();
  try {
    const sent = await link.upload(device.id, file, (bytes, total) => {
      $("companion-progress").value = Math.round(bytes / total * 100);
    });
    lastSent = { name: sent.name, target: device.id, previous: device.transfer?.id };
    $("companion-file").value = "";
  } catch (error) { fileIssue = companionMessage(error, t); }
  finally { uploading = false; render(); }
};

render();
link.resume();
document.addEventListener("visibilitychange", () => { if (!document.hidden) link.resume(); });
setInterval(renderClock, 1000);
