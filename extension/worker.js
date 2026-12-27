import { videoId, watchedVideoPrefix, watchUrl } from "./video.js";
import { saveForLater } from "./saved.js";
import { readTranscript } from "./transcript.js";

const youtube = "https://www.youtube.com/*";
const menuId = "quick-summary";
const factId = "quick-summary-facts";
const saveId = "quick-summary-save";
const savedId = "quick-summary-saved";
const requests = new Map();
const queueWrites = new Map();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    const videoMenu = {
      contexts: ["link"],
      documentUrlPatterns: [youtube],
      targetUrlPatterns: [
        "https://www.youtube.com/watch*",
        "https://www.youtube.com/shorts/*",
        "https://www.youtube.com/live/*",
        "https://youtu.be/*"
      ]
    };
    chrome.contextMenus.create({ ...videoMenu, id: menuId, title: "Quick Summary" });
    chrome.contextMenus.create({ ...videoMenu, id: factId, title: "Fact Check" });
    chrome.contextMenus.create({ ...videoMenu, id: saveId, title: "Save for later" });
    chrome.contextMenus.create({ ...videoMenu, id: savedId, title: "Open saved list" });
  });
});

function writeQueue(windowId, update) {
  const key = "queue:" + windowId;
  const previous = queueWrites.get(windowId) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const stored = await chrome.storage.session.get(key);
    const queue = stored[key] ?? [];
    const updated = await update(queue);
    if (updated === queue) return false;
    await chrome.storage.session.set({ [key]: updated });
    return true;
  });
  queueWrites.set(windowId, write);
  const clear = () => {
    if (queueWrites.get(windowId) === write) queueWrites.delete(windowId);
  };
  write.then(clear, clear);
  return write;
}

function openPanel(tab, view) {
  // Open synchronously during the user gesture. A panel that is already open
  // also needs to hear which section the user requested.
  const opened = chrome.sidePanel.open({ windowId: tab.windowId });
  return Promise.all([opened, chrome.storage.session.set({ ["view:" + tab.windowId]: view })]);
}

function openSummary(tab, id, facts = false) {
  if (!Number.isInteger(tab?.windowId) || tab.windowId < 0) return;
  const opened = openPanel(tab, facts ? "facts" : "recaps");
  if (!id) return opened;

  return Promise.all([opened, enqueue(tab.windowId, id, facts)]);
}

function enqueue(windowId, id, facts) {
  const request = { id, windowId, requestId: crypto.randomUUID(), facts };
  return writeQueue(windowId, (queue) => (
    queue.some((entry) => entry.id === id && Boolean(entry.facts) === facts) ? queue : [...queue, request]
  ));
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === saveId) return saveForLater(info, tab).catch(console.error);
  if (info.menuItemId === savedId && tab) return openPanel(tab, "saved").catch(console.error);
  if (info.menuItemId === factId) return openSummary(tab, videoId(info.linkUrl), true)?.catch(console.error);
  if (info.menuItemId === menuId) openSummary(tab, videoId(info.linkUrl))?.catch(console.error);
});

chrome.action.onClicked.addListener((tab) => {
  openSummary(tab, videoId(tab.url))?.catch(console.error);
});

chrome.windows.onRemoved.addListener((id) => {
  for (const [key, request] of requests) {
    if (key.startsWith(id + ":")) request.controller.abort();
  }
  (queueWrites.get(id) ?? Promise.resolve()).finally(() => (
    chrome.storage.session.remove(["queue:" + id, "request:" + id, "result:" + id, "view:" + id])
  )).catch(console.error);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "open-saved" && sender.tab && sender.url?.startsWith("https://www.youtube.com/")) {
    openPanel(sender.tab, "saved").then(() => sendResponse(true), () => sendResponse(false));
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("panel.html")) return;
  const { type, request, result } = message ?? {};
  if (!request || !videoId(watchUrl(request.id)) || !Number.isInteger(request.windowId)) return;
  const { id, windowId, requestId } = request;
  const matches = (entry) => entry.id === id && entry.requestId === requestId;
  const key = windowId + ":" + id + ":" + (requestId ?? "");

  if (type === "start-facts") {
    Promise.all([enqueue(windowId, id, true), chrome.storage.session.set({ ["view:" + windowId]: "facts" })])
      .then(() => sendResponse(true), () => sendResponse(false));
    return true;
  }
  if (type === "dismiss-summary") {
    writeQueue(windowId, (queue) => queue.filter((entry) => !matches(entry))).then(() => {
      requests.get(key)?.controller.abort();
      sendResponse(true);
    }, () => sendResponse(false));
    return true;
  }
  if (type === "save-summary" || type === "save-facts") {
    if (result?.id !== id) return;
    writeQueue(windowId, async (queue) => {
      const index = queue.findIndex(matches);
      if (index === -1 || Boolean(queue[index].facts) !== (type === "save-facts")) return queue;
      if (type === "save-facts") return queue.with(index, { ...queue[index], result });
      let watched = false;
      try {
        await chrome.storage.local.set({ [watchedVideoPrefix + id]: true });
        watched = true;
      } catch (error) {
        console.warn("Couldn’t mark the summarized video as watched.", error);
      }
      return queue.with(index, { ...queue[index], result: { ...result, watched } });
    }).then(sendResponse, () => sendResponse(false));
    return true;
  }

  if (type !== "get-transcript") return;
  const previous = requests.get(key);
  if (previous) {
    previous.result.then(sendResponse);
    return true;
  }

  const controller = new AbortController();
  const transcript = fetchTranscript(request, controller.signal)
    .catch(() => ({ status: "transcript-error" }))
    .finally(() => requests.delete(key));
  requests.set(key, { controller, result: transcript });
  transcript.then(sendResponse);
  return true;
});

async function fetchTranscript(request, signal) {
  const tab = await chrome.tabs.create({ windowId: request.windowId, active: false, url: "about:blank" });
  const close = () => chrome.tabs.remove(tab.id).catch(() => {});
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const url = new URL(watchUrl(request.id));
    url.searchParams.set("hl", "en");
    await chrome.tabs.update(tab.id, { muted: true, url: url.href });
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      const current = await chrome.tabs.get(tab.id);
      if (videoId(current.url) === request.id) {
        const [entry] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          injectImmediately: true,
          func: readTranscript,
          args: [request.id]
        });
        return entry?.result ?? { status: "transcript-error" };
      }
      if (current.url?.startsWith("https://consent.youtube.com/")) return { status: "consent" };
      await delay(120);
    }
    return { status: "unavailable" };
  } finally {
    signal.removeEventListener("abort", close);
    await close();
  }
}
