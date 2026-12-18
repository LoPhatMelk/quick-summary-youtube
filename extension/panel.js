import { analyze, createModel, modelAvailability } from "./model.js";
import { formatTime, watchUrl } from "./video.js";

const el = (id) => document.getElementById(id);
const jobs = new Map();
const maxConcurrent = 3;
const labels = {
  delivers: "Delivers",
  "partly-delivers": "Partly delivers",
  misses: "Misses the title",
  unclear: "Unclear from captions"
};
const captionErrors = {
  "no-captions": "YouTube didn’t show a transcript for this video.",
  unavailable: "YouTube couldn’t open this video for analysis.",
  consent: "Open the video and finish YouTube’s consent screen, then try again."
};

let windowId;
let modelState = "checking";
let running = 0;

function renderBanner() {
  const title = el("status-title");
  const message = el("status-text");
  const action = el("status-action");
  el("status").hidden = jobs.size > 0 && modelState === "available";
  el("progress").hidden = modelState !== "setting-up";
  action.hidden = modelState !== "needs-setup" && modelState !== "setup-error";
  if (modelState === "needs-setup" || modelState === "setup-error") {
    title.textContent = modelState === "setup-error" ? "Couldn’t set up Chrome AI" : "Set up Chrome AI";
    message.textContent = modelState === "setup-error"
      ? "Check your internet connection and try the model download again."
      : "Download Chrome’s AI model once to process your queued videos on this device.";
  } else if (modelState === "setting-up") {
    title.textContent = "Setting up Chrome AI";
    message.textContent = "Keep this panel open while Chrome downloads its model.";
  } else if (modelState === "unavailable") {
    title.textContent = "Chrome AI unavailable";
    message.textContent = "Update desktop Chrome and check Chrome’s built-in AI requirements.";
  } else {
    title.textContent = "Pick a video";
    message.textContent = "Right-click a YouTube thumbnail and choose Quick Summary.";
  }
}

function createJob(request) {
  const card = el("card").content.firstElementChild.cloneNode(true);
  const fields = Object.fromEntries(
    Array.from(card.querySelectorAll("[data-field]"), (element) => [element.dataset.field, element])
  );
  const job = { request, card, fields, state: "queued", controller: new AbortController() };
  fields.title.textContent = request.title || "YouTube video";
  fields.video.href = watchUrl(request.id);
  fields.dismiss.addEventListener("click", async () => {
    fields.dismiss.disabled = true;
    fields["dismiss-error"].hidden = true;
    try {
      if (await chrome.runtime.sendMessage({ type: "dismiss-summary", request })) return;
    } catch (error) {
      console.error(error);
    }
    fields.dismiss.disabled = false;
    fields["dismiss-error"].hidden = false;
  });
  fields.retry.addEventListener("click", () => {
    setJobState(job, "queued", "Queued");
    drain();
  });
  el("queue").append(card);
  return job;
}

function setJobState(job, state, text) {
  const { fields } = job;
  job.state = state;
  fields.status.hidden = state === "done";
  fields.spinner.hidden = state !== "working";
  fields["status-text"].textContent = text;
  fields.actions.hidden = state !== "error" && state !== "done";
  fields.retry.hidden = state !== "error";
}

function showResult(job, result) {
  const { fields } = job;
  setJobState(job, "done", "");
  fields.title.textContent = result.title;
  fields.summary.textContent = result.summary;
  fields.summary.hidden = false;
  fields["verdict-block"].hidden = false;
  fields.verdict.textContent = labels[result.verdict];
  fields.verdict.dataset.verdict = result.verdict;
  fields.reason.textContent = result.reason;
  fields.jump.hidden = result.jump === null;
  if (!fields.jump.hidden) {
    fields.jump.href = watchUrl(result.id, result.jump);
    fields.jump.textContent = "Jump to " + (result.approximateJump ? "~" : "") + formatTime(result.jump);
  }
  const source = result.sampled ? "Based on sampled captions" : "Based on captions";
  const watched = result.watched === true ? " · Marked watched on Home" :
    result.watched === false ? " · Couldn’t mark watched" : "";
  fields.source.textContent = source + watched;
  fields.source.hidden = false;
}

function syncQueue(entries = []) {
  const requests = new Map(entries.map((request) => [request.id, request]));
  for (const [id, job] of jobs) {
    const request = requests.get(id);
    if (request && request.requestId === job.request.requestId) continue;
    jobs.delete(id);
    job.controller.abort();
    job.card.remove();
  }

  for (const request of entries) {
    let job = jobs.get(request.id);
    if (!job) {
      job = createJob(request);
      jobs.set(request.id, job);
    }
    if (request.result && job.state !== "done") showResult(job, request.result);
  }
  renderBanner();
  drain();
}

function drain() {
  if (modelState !== "available") return;
  for (const job of jobs.values()) {
    if (running >= maxConcurrent) break;
    if (job.state !== "queued") continue;
    running++;
    setJobState(job, "working", "Getting captions…");
    run(job).finally(() => {
      running--;
      drain();
    });
  }
}

async function run(job) {
  const { request, fields } = job;
  const { signal } = job.controller;
  let session;
  try {
    const model = createModel(signal);
    const captions = job.evidence ?? chrome.runtime.sendMessage({ type: "get-transcript", request });
    const outcomes = await Promise.allSettled([model, captions]);
    if (outcomes[0].status === "fulfilled") session = outcomes[0].value;
    if (signal.aborted || job.state === "done") return;
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") throw outcome.reason;
    }
    const evidence = outcomes[1].value;
    const title = evidence?.title || request.title || "YouTube video";
    fields.title.textContent = title;
    if (evidence?.status !== "ok") {
      setJobState(job, "error", captionErrors[evidence?.status] ?? "Couldn’t read the transcript. Try again.");
      return;
    }
    job.evidence = evidence;
    setJobState(job, "working", "Writing recap…");
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
    const result = { ...await analyze(session, title, evidence.rows, deadline), title, id: request.id };
    if (signal.aborted || job.state === "done") return;
    const saved = await chrome.runtime.sendMessage({ type: "save-summary", request, result }).catch((error) => {
      console.error(error);
      return false;
    });
    if (!saved && !signal.aborted && job.state !== "done") showResult(job, { ...result, watched: false });
  } catch (error) {
    if (signal.aborted) return;
    console.error(error);
    if (job.state !== "done") setJobState(job, "error", "Chrome couldn’t finish this recap. Try again.");
  } finally {
    session?.destroy();
  }
}

async function setupModel() {
  modelState = "setting-up";
  el("progress").removeAttribute("value");
  renderBanner();
  try {
    // The create call must start during the setup button's user gesture.
    const session = await createModel(undefined, (fraction) => { el("progress").value = fraction; });
    session.destroy();
    modelState = "available";
  } catch (error) {
    console.error(error);
    modelState = "setup-error";
  }
  renderBanner();
  drain();
}

async function initialize() {
  el("status-action").addEventListener("click", setupModel);
  windowId = (await chrome.windows.getCurrent()).id;
  const key = "queue:" + windowId;
  let observed = false;
  chrome.storage.session.onChanged.addListener((changes) => {
    if (!changes[key]) return;
    observed = true;
    syncQueue(changes[key].newValue);
  });
  const stored = await chrome.storage.session.get(key);
  if (!observed) syncQueue(stored[key]);

  try {
    const availability = await modelAvailability();
    modelState = ["available", "unavailable"].includes(availability) ? availability : "needs-setup";
  } catch (error) {
    console.error(error);
    modelState = "unavailable";
  }
  renderBanner();
  drain();
}

initialize().catch(console.error);
