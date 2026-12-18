import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

const home = "https://www.youtube.com/";
const search = home + "results?search_query=quick+summary";
const regular = "jNQXAC9IVRw";
const short = "RD_Jwka9NaY";
const canceled = "aqz-KE-bpKQ";
const untouched = "0r6DrlY6Yqw";
const path = resolve(process.argv[2] ?? "extension");
const html = Buffer.from([
  '<!doctype html><style>a{display:block;width:240px;height:100px}ytd-rich-item-renderer{display:block}</style>',
  '<ytd-rich-grid-renderer>',
  '<ytd-rich-item-renderer id="regular"><a id="thumbnail" href="/watch?v=' + regular + '">Regular video</a></ytd-rich-item-renderer>',
  '<ytd-rich-item-renderer id="short"><yt-shorts-lockup-view-model><a class="shortsLockupViewModelHostEndpoint" href="/shorts/' + short + '">Short</a></yt-shorts-lockup-view-model></ytd-rich-item-renderer>',
  '<ytd-rich-item-renderer id="canceled"><a id="thumbnail" href="/watch?v=' + canceled + '">Another video</a></ytd-rich-item-renderer>',
  '</ytd-rich-grid-renderer>'
].join("")).toString("base64");

async function waitFor(tab, expression, message) {
  const limit = Date.now() + 8000;
  while (Date.now() < limit) {
    if (await tab.evaluate(expression).catch(() => false)) return;
    await pause(80);
  }
  assert.fail(message);
}

async function openFeed(chrome) {
  const feed = await page(chrome, "about:blank");
  await feed.command("Fetch.enable", { patterns: [
    { urlPattern: home, resourceType: "Document" },
    { urlPattern: search, resourceType: "Document" }
  ] });
  chrome.on(({ method, params }) => {
    if (method !== "Fetch.requestPaused") return;
    feed.command("Fetch.fulfillRequest", {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/html; charset=utf-8" }],
      body: html
    }).catch(console.error);
  });
  await feed.command("Page.navigate", { url: home });
  return feed;
}

const shown = (id) => "document.querySelector('#" + id + "')?.checkVisibility() === true";
const hidden = (id) => "document.querySelector('#" + id + "')?.checkVisibility() === false";
const completedAreHidden = [hidden("regular"), hidden("short"), shown("canceled")].join(" && ");

let chrome = await launch();
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path });
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  const windowId = await panel.evaluate("chrome.windows.getCurrent().then(window => window.id)");
  await panel.evaluate("chrome.storage.local.remove(" + JSON.stringify(
    [regular, short, canceled].map((id) => "watched:" + id)
  ) + ")");
  const feed = await openFeed(chrome);
  await waitFor(feed, shown("regular") + " && " + shown("short"), "Unwatched thumbnails should be visible.");

  const requests = [regular, short].map((id) => ({ id, windowId, requestId: id }));
  await panel.evaluate("chrome.storage.session.set(" + JSON.stringify({ ["queue:" + windowId]: requests }) + ")");
  const resultFor = (request) => ({
    type: "save-summary",
    request,
    result: { id: request.id, title: "Test video", summary: "Finished recap.", verdict: "delivers", reason: "Matched.", jump: null }
  });
  const messages = [
    ...requests.map(resultFor),
    resultFor({ id: canceled, windowId, requestId: "already-dismissed" })
  ];
  assert.deepEqual(await panel.evaluate("Promise.all(" + JSON.stringify(messages) +
    ".map(message => chrome.runtime.sendMessage(message)))"), [true, true, false]);
  await waitFor(feed, completedAreHidden, "Completed videos should disappear and a dismissed request should stay visible.");

  await feed.command("Page.reload");
  await waitFor(feed, completedAreHidden, "Watched videos and Shorts should stay hidden after refreshing Home.");
  await feed.evaluate("document.querySelector('#regular a').href = '/watch?v=" + untouched + "'; true");
  await waitFor(feed, shown("regular"), "YouTube must be able to reuse a card for an unwatched video.");

  const point = await feed.evaluate("(() => { const r = document.querySelector('#canceled a').getBoundingClientRect(); return {x: r.x + 20, y: r.y + 20}; })()");
  await chrome.send("Target.activateTarget", { targetId: feed.targetId });
  const click = async () => {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await feed.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...point });
    }
  };
  await click();
  await waitFor(feed, "document.querySelector('#canceled a')?.dataset.quickSummaryNext?.startsWith('Preview unavailable')",
    "A missing preview should show its inline status.");
  await click();
  assert.equal(await feed.evaluate("location.href"), home, "Dismissing an unavailable preview must not navigate.");
  assert.equal(await feed.evaluate("document.querySelector('#canceled a').hasAttribute('data-quick-summary-next')"), false);

  await feed.command("Page.navigate", { url: search });
  await waitFor(feed, shown("regular") + " && " + shown("short"), "Search must still show the summarized videos.");
  await chrome.close();

  chrome = await launch();
  assert.equal((await chrome.send("Extensions.loadUnpacked", { path })).id, id);
  const restarted = await openFeed(chrome);
  await waitFor(restarted, completedAreHidden, "Watched marks should survive a full restart of Chrome.");
  console.log("Completed videos and Shorts stay hidden on Home across refresh and restart. Canceled recaps, recycled cards, and search remain visible. Unavailable preview clicks stay on the page.");
} finally {
  await chrome.close();
}

