import { CompanionError, CompanionLink, deviceName } from "./companion-client.js";
import { companionCopy, companionMessage, translateCompanion } from "./companion-copy.js";
import { maxPreviewLength } from "./companion-protocol.js";
import { openSlideImage } from "./slide-image.js";

export const presenterDialog = `
<dialog id="device-dialog" aria-labelledby="device-title">
  <div class="dialog-body">
    <div class="card-top">
      <h2 id="device-title" data-companion-copy="devices"></h2>
      <button class="button quiet" type="button" data-dismiss="device-dialog" data-companion-copy="close"></button>
    </div>
    <form id="device-form">
      <p class="subtle" data-companion-copy="pairingHelp"></p>
      <div class="form-row device-fields">
        <label><span data-companion-copy="code"></span><input id="device-code" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
        <label><span data-companion-copy="name"></span><input id="device-name" maxlength="56" required></label>
      </div>
      <button class="button primary" id="device-connect" type="submit" data-companion-copy="join"></button>
    </form>
    <div id="device-paired" class="device-paired" hidden>
      <div><strong id="device-room-code"></strong><p id="device-room-name" class="subtle"></p></div>
      <button class="button alt" type="button" id="device-disconnect" data-companion-copy="leave"></button>
    </div>
    <p id="device-message" role="status"></p>
    <a class="button alt device-panel-link" href="/companion.html" target="_blank" rel="noopener" data-companion-copy="panel"></a>
  </div>
</dialog>
`;

async function slideImage(page) {
  const prefix = "data:image/jpeg;base64,";
  if (page.blob?.type === "image/jpeg" && prefix.length + Math.ceil(page.blob.size / 3) * 4 <= maxPreviewLength) {
    const bytes = new Uint8Array(await page.blob.arrayBuffer());
    return prefix + btoa(String.fromCharCode(...bytes));
  }
  const image = await openSlideImage(page);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(420 / image.width, 280 / image.height, 1);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let jpeg = canvas.toDataURL("image/jpeg", .61);
    if (jpeg.length > maxPreviewLength) jpeg = canvas.toDataURL("image/jpeg", .4);
    return jpeg.length <= maxPreviewLength ? jpeg : null;
  } finally {
    image.close?.();
  }
}

export function mountPresenterCompanion(root, { getLanguage, getActivity, getPage, canReceive, importFile }) {
  const $ = id => root.querySelector("#" + id);
  const strings = () => companionCopy(getLanguage());
  let previewPage, preview, generation = 0, viewId = "";
  let receiving = null, receipt = null, issue = null, pairing = false;
  const sentView = () => {
    const page = getPage();
    if (page && page !== previewPage) {
      previewPage = page;
      preview = null;
      const id = Date.now().toString(36) + "-" + ++generation;
      viewId = id;
      slideImage(page).then(jpeg => {
        if (jpeg && viewId === id) preview = { id, jpeg };
      }).catch(() => {});
    }
    return { activity: { ...getActivity(), viewId }, preview };
  };
  const link = new CompanionLink("presenter", {
    snapshot: sentView,
    update: (state, error) => {
      issue = error;
      render();
      if (state?.transfer) receive(state.transfer);
    }
  });

  function render() {
    const t = strings();
    const paired = Boolean(link.identity);
    const live = paired && Boolean(link.state) && !issue;
    $("device-button").dataset.connected = String(live);
    $("device-form").hidden = paired;
    $("device-paired").hidden = !paired;
    $("device-connect").disabled = pairing;
    $("device-room-code").textContent = link.identity?.code || "";
    $("device-room-name").textContent = link.identity?.name || "";
    $("device-message").textContent = issue ? paired ? t.reconnecting : companionMessage(issue, t) :
      live ? t.continueVR : paired || pairing ? t.connecting : "";
  }

  async function report(transfer) {
    try { await link.command("finish", { id: transfer.id, ...receipt.outcome }); } catch {}
  }

  async function receive(transfer) {
    if (!["queued", "loading"].includes(transfer.state) || receiving || !canReceive()) return;
    if (receipt?.id === transfer.id) {
      await report(transfer);
      return;
    }
    const controller = new AbortController();
    receiving = controller;
    try {
      await importFile(progress => link.receive(transfer, progress, controller.signal), controller.signal);
      receipt = { id: transfer.id, outcome: { loaded: true } };
    } catch (error) {
      if (controller.signal.aborted || (error instanceof CompanionError &&
        (!error.status || [429, 502, 503, 504].includes(error.status)))) return;
      receipt = { id: transfer.id, outcome: { loaded: false, error: error.message } };
    } finally {
      if (receiving === controller) receiving = null;
    }
    if (receipt?.id === transfer.id && !controller.signal.aborted) await report(transfer);
  }

  $("device-name").value = link.identity?.name || deviceName(getLanguage());
  $("device-button").onclick = () => {
    $("device-dialog").showModal();
    render();
    link.resume();
  };
  $("device-form").onsubmit = async event => {
    event.preventDefault();
    if (pairing) return;
    issue = null;
    pairing = true;
    render();
    try { await link.connect("join", $("device-name").value, $("device-code").value); }
    catch (error) { issue = error; }
    finally {
      pairing = false;
      render();
    }
  };
  $("device-disconnect").onclick = async () => {
    receiving?.abort();
    receipt = null;
    await link.leave();
  };
  const translate = () => { translateCompanion(root, getLanguage()); render(); };
  translate();
  link.resume();
  return translate;
}
