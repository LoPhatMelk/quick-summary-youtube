import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

async function waitFor(read, matches, message) {
  const deadline = Date.now() + 15000;
  let state;
  do {
    state = await read();
    if (matches(state)) return state;
    await pause(150);
  } while (Date.now() < deadline);
  assert.fail(message + " " + JSON.stringify(state));
}

const chrome = await launch();
try {
  await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] ?? "extension") });
  const url = "https://www.youtube.com/@TechnologyConnections/videos";
  const feed = await page(chrome, url);
  const previewErrors = [];
  chrome.on(({ method, params }) => {
    if (method !== "Runtime.exceptionThrown") return;
    const error = params.exceptionDetails.exception?.description;
    if (error?.includes("/native-preview.js:")) previewErrors.push(error);
  });
  await feed.command("Runtime.enable");
  await feed.command("Emulation.setDeviceMetricsOverride", {
    width: 1440, height: 980, deviceScaleFactor: 1, mobile: false
  });
  await chrome.send("Target.activateTarget", { targetId: feed.targetId });

  const card = await waitFor(() => feed.evaluate("(" + (() => {
    const anchor = [...document.querySelectorAll('a.ytLockupViewModelContentImage[href^="/watch"]')]
      .find(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.top >= 130 && bounds.bottom < innerHeight && bounds.width > 0;
      });
    if (!anchor) return null;
    const id = new URL(anchor.href).searchParams.get("v");
    const pageData = document.querySelector("ytd-app")?.data?.response ?? window.ytInitialData;
    if (!JSON.stringify(pageData?.contents ?? {}).includes('"contentId":"' + id + '"')) return null;
    const bounds = anchor.getBoundingClientRect();
    return {
      id,
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2
    };
  }).toString() + ")()"), state => state, "YouTube should render a visible desktop video thumbnail.");

  const click = async ({ x, y }) => {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await feed.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, x, y });
    }
  };
  const read = () => feed.evaluate("(" + (() => {
    const active = document.querySelector("ytd-video-preview[data-quick-summary-next]");
    const player = active ?? document.querySelector("ytd-video-preview");
    const href = player?.querySelector("a.ytdVideoPreviewMediaContainerLink")?.getAttribute("href");
    const video = player?.querySelector("video");
    const bounds = player?.getBoundingClientRect();
    return {
      url: location.href,
      id: href ? new URL(href, location.href).searchParams.get("v") : null,
      visible: !!active?.checkVisibility(),
      status: active?.dataset.quickSummaryNext ?? document.querySelector("a[data-quick-summary-next]")?.dataset.quickSummaryNext,
      time: video?.currentTime,
      playing: !!video && !video.paused,
      error: video?.error?.message,
      point: bounds && { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
    };
  }).toString() + ")()");
  await click(card);
  const playing = await waitFor(read, state => state.visible && state.id === card.id && state.playing && state.time > 0.3,
    "The newer desktop thumbnail " + card.id + " should play inside the feed.");
  assert.equal(playing.url, url);
  await click(playing.point);
  await waitFor(read, state => !state.playing && state.url === url, "The next click should stop playback without navigating.");
  assert.deepEqual(previewErrors, [], "YouTube should accept the preview and stop actions without exceptions.");
  console.log("Live desktop video started and stopped inside its thumbnail.");
} finally {
  await chrome.close();
}

