import { analyze, createModel, modelAvailability } from "./model.js";
import { extractClaims, extractionPrompt } from "./claims.js";
import { showFacts } from "./fact-check.js";
import { savedPrefix } from "./saved.js";
import { formatTime, watchUrl } from "./video.js";

const el = (id) => document.getElementById(id);
const jobs = new Map();
const jobKey = (request) => (request.facts ? "facts:" : "recap:") + request.id;
const views = ["recaps", "facts", "saved"];
let activeView = "recaps";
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
  const facts = activeView === "facts";
  const visible = Array.from(jobs.values()).filter((job) => Boolean(job.request.facts) === facts);
  // A late model-availability response must not insert a setup banner above
  // completed cards and move the reader's scroll position.
  const ready = modelState === "available" || visible.every((job) => job.state === "done");
  el("status").hidden = activeView === "saved" || visible.length > 0 && ready;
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
  } else if (facts) {
    title.textContent = "Check a video’s claims";
    message.textContent = "Right-click a YouTube thumbnail and choose Fact Check, or start from a recap. Review statements here before searching for sources.";
  } else {
    title.textContent = "Pick a video";
    message.textContent = "Right-click a thumbnail, open the Quick Summary for YouTube menu and choose Quick Summary.";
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
  if (request.facts) {
    fields.dismiss.title = "Dismiss fact check";
    fields.dismiss.setAttribute("aria-label", fields.dismiss.title);
    fields["dismiss-error"].textContent = "Couldn’t dismiss this fact check. Try again.";
  } else {
    fields.check.addEventListener("click", async () => {
      fields.check.disabled = true;
      try {
        const started = await chrome.runtime.sendMessage({ type: "start-facts", request });
        if (!started) throw new Error();
        jobs.get("facts:" + request.id)?.card.scrollIntoView({ block: "start" });
      } catch {
        fields.check.textContent = "Retry Fact Check";
      } finally {
        fields.check.disabled = false;
      }
    });
  }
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
  if (request.facts) el("facts").prepend(card);
  else el("queue").append(card);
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
  if (job.request.facts) {
    fields.facts.hidden = false;
    showFacts(fields.facts, result, job.controller.signal, () =>
      chrome.runtime.sendMessage({ type: "save-facts", request: job.request, result })
    );
    return;
  }
  fields.check.hidden = false;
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
  const watched = result.watched === true ? " · Marked watched" :
    result.watched === false ? " · Couldn’t mark watched" : "";
  fields.source.textContent = source + watched;
  fields.source.hidden = false;
}

function syncQueue(entries = []) {
  const requests = new Map(entries.map((request) => [jobKey(request), request]));
  for (const [id, job] of jobs) {
    const request = requests.get(id);
    if (request && request.requestId === job.request.requestId) continue;
    jobs.delete(id);
    job.controller.abort();
    job.card.remove();
  }

  for (const request of entries) {
    let job = jobs.get(jobKey(request));
    if (!job) {
      job = createJob(request);
      jobs.set(jobKey(request), job);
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
    const model = createModel(signal, undefined, request.facts ? extractionPrompt : undefined);
    // Reuse captions already read in this panel without persisting transcripts.
    const sibling = jobs.get(jobKey({ id: request.id, facts: !request.facts }));
    const captions = job.evidence ?? sibling?.evidence ?? chrome.runtime.sendMessage({ type: "get-transcript", request });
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
    if (request.facts) {
      setJobState(job, "working", "Finding claims on this device…");
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      const result = { ...await extractClaims(session, evidence.rows, deadline), title, id: request.id };
      if (signal.aborted || job.state === "done") return;
      const saved = await chrome.runtime.sendMessage({ type: "save-facts", request, result }).catch(() => false);
      if (!saved && !signal.aborted && job.state !== "done") {
        showResult(job, result);
        fields.source.textContent = "Couldn’t save this check. Keep the panel open.";
        fields.source.hidden = false;
      }
      return;
    }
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
    if (job.state !== "done") setJobState(job, "error", request.facts
      ? "Chrome couldn’t identify claims. Try again." : "Chrome couldn’t finish this recap. Try again.");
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

function showView(view) {
  activeView = views.includes(view) ? view : "recaps";
  for (const name of views) {
    el(name).hidden = name !== activeView;
    el("show-" + name).setAttribute("aria-pressed", String(name === activeView));
  }
  renderBanner();
}

const savedDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
let savedRead = 0;
async function refreshSaved() {
  const read = ++savedRead;
  try {
    const keys = (await chrome.storage.local.getKeys()).filter((key) => key.startsWith(savedPrefix));
    const videos = await chrome.storage.local.get(keys);
    if (read !== savedRead) return;
    const rows = document.createDocumentFragment();
    for (const [key, video] of Object.entries(videos).sort((a, b) => b[1].savedAt - a[1].savedAt)) {
      const id = key.slice(savedPrefix.length);
      if (!/^[\w-]{11}$/.test(id)) continue;
      const row = el("saved-card").content.firstElementChild.cloneNode(true);
      const kind = video.short ? "Short" : "Video";
      const title = video.title || "YouTube " + kind + " · " + id;
      row.querySelector("a").href = video.short ? "https://www.youtube.com/shorts/" + id : watchUrl(id);
      row.querySelector(".saved-kind").classList.toggle("short", video.short);
      row.querySelector("strong").textContent = title;
      row.querySelector(".saved-detail").textContent = kind + " · " + savedDate.format(video.savedAt);
      const remove = row.querySelector(".dismiss");
      remove.setAttribute("aria-label", "Remove from saved list, " + title);
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await chrome.storage.local.remove(key);
        } catch {
          remove.disabled = false;
          el("saved-error").textContent = "Couldn’t remove the video. Try again.";
          el("saved-error").hidden = false;
        }
      });
      rows.append(row);
    }
    el("saved-error").hidden = true;
    el("saved-empty").hidden = rows.childElementCount > 0;
    el("saved-count").textContent = String(rows.childElementCount);
    el("saved-list").replaceChildren(rows);
  } catch {
    el("saved-error").textContent = "Couldn’t load saved videos. Reopen the panel to try again.";
    el("saved-error").hidden = false;
  }
}

async function initialize() {
  el("status-action").addEventListener("click", setupModel);
  windowId = (await chrome.windows.getCurrent()).id;
  const key = "queue:" + windowId;
  const viewKey = "view:" + windowId;
  let observedView = false;
  for (const view of views) {
    el("show-" + view).addEventListener("click", () => {
      showView(view);
      chrome.storage.session.set({ [viewKey]: view }).catch(console.warn);
    });
  }
  chrome.storage.local.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((key) => key.startsWith(savedPrefix))) refreshSaved();
  });
  refreshSaved();
  let observed = false;
  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes[viewKey]) {
      observedView = true;
      showView(changes[viewKey].newValue);
    }
    if (!changes[key]) return;
    observed = true;
    syncQueue(changes[key].newValue);
  });
  const stored = await chrome.storage.session.get([key, viewKey]);
  if (!observedView) showView(stored[viewKey]);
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
