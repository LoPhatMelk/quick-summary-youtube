import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { checkPreviewFinish } from "./check-preview-finish.mjs";
import { checkCaptionLayout } from "./check-caption-layout.mjs";
import { launch, page } from "./chrome-test.mjs";

async function waitFor(read, matches, message) {
  const deadline = Date.now() + 20000;
  let state;
  do {
    state = await read();
    if (matches(state)) return state;
    await pause(150);
  } while (Date.now() < deadline);
  assert.fail(message + " " + JSON.stringify(state));
}

// Search shelves rotate between sessions. Pick a real Short with no caption
// tracks, independently of the extension's own full-screen CC button.
async function uncaptionedShort(chrome, feed) {
  if (process.env.QUICK_SUMMARY_NO_CC_SHORT) return "/shorts/" + process.env.QUICK_SUMMARY_NO_CC_SHORT;
  const ids = await waitFor(() => feed.evaluate(`[...new Set([...document.querySelectorAll(
    'ytm-shorts-lockup-view-model a.shortsLockupViewModelHostEndpoint[href^="/shorts/"]')]
    .filter(a => a.parentElement.data?.inlinePlayerData && a.getBoundingClientRect().height > 140)
    .map(a => a.pathname.split("/")[2]))]`), ids => ids.length >= 2, "Need a shelf of Shorts");
  for (const id of ids.slice(0, 8)) {
    const watch = await page(chrome, "https://www.youtube.com/watch?v=" + id);
    try {
      const meta = await waitFor(() => watch.evaluate(`(() => {
        const data = window.ytInitialPlayerResponse;
        return data && { state: data.playabilityStatus?.status, id: data.videoDetails?.videoId,
          seconds: Number(data.videoDetails?.lengthSeconds),
          tracks: data.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length ?? 0 };
      })()`), data => data?.state, "Expected YouTube player metadata");
      if (meta.state === "OK" && meta.id === id && meta.seconds > 5 && !meta.tracks) return "/shorts/" + id;
    } finally {
      await chrome.send("Target.closeTarget", { targetId: watch.targetId });
    }
  }
  assert.fail("No playable Short without caption tracks in this shelf.");
}

async function checkPreview(chrome, query, path, captioned) {
  const feed = await page(chrome, "https://www.youtube.com/results?search_query=" + query);
  await feed.command("Emulation.setDeviceMetricsOverride", {
    width: 1340, height: 980, deviceScaleFactor: 1, mobile: false
  });
  if (!path) path = await uncaptionedShort(chrome, feed);
  await chrome.send("Target.activateTarget", { targetId: feed.targetId });
  const click = async (selector, scroll = false) => {
    const point = await waitFor(() => feed.evaluate(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      if (!target) return null;
      if (${scroll}) target.scrollIntoView({ block: "center", inline: "center" });
      const r = target.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return r.width && target.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`), Boolean, "Cannot click " + selector);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await feed.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...point });
    }
  };

  const read = () => feed.evaluate("(" + (() => {
    const host = document.querySelector("ytd-video-preview[data-quick-summary-next]");
    const player = host?.querySelector("#inline-preview-player");
    const media = host?.querySelector("video");
    const cc = host?.querySelector(".quick-summary-cc");
    const settings = localStorage.getItem("yt-player-caption-persistence");
    return {
      url: location.href, full: !!document.fullscreenElement, pinned: !!host,
      playing: [...document.querySelectorAll("ytd-video-preview video")].some(v => !v.paused),
      time: media?.currentTime, paused: media?.paused, muted: media?.muted,
      ad: player?.classList.contains("ad-showing"), enabled: player?.isSubtitlesOn?.(),
      count: [...(host?.querySelectorAll(".quick-summary-cc,.quick-summary-captions,.ytmClosedCaptioningButtonButton,.ytp-subtitles-button") ?? [])]
        .filter(b => b.checkVisibility({checkVisibilityCSS:true}) && b.getBoundingClientRect().width > 0).length,
      button: cc?.hidden ? undefined : cc?.textContent, pressed: cc?.getAttribute("aria-pressed"), disabled: cc?.disabled,
      preference: settings && JSON.parse(settings).data
    };
  }).toString() + ")()");

  const thumb = path.startsWith("/shorts/") ? "a.shortsLockupViewModelHostEndpoint" : "a#thumbnail";
  const preference = (await read()).preference;
  await click(thumb + '[href^="' + path + '"]', true);
  const inline = await waitFor(read, s => !s.paused && s.time > 0.8 && !s.ad, "Preview should play " + path);
  assert.equal(inline.button, undefined, "Keep CC out of the thumbnail controls.");
  assert.equal(inline.enabled, false, "Start the thumbnail with captions off.");
  assert.equal(inline.preference, preference, "Leave watch-page captions alone.");
  await click(".quick-summary-fullscreen");
  const matches = (s, on) => s.full && !s.disabled && s.enabled === on &&
    s.pressed === String(on) && s.button === "CC" && s.count === 1;
  let current = await waitFor(read, s => captioned ? matches(s, false) : s.full && s.disabled && s.count === 1,
    "The CC button should reflect YouTube caption availability.");
  assert.equal(current.preference, preference);
  for (const on of captioned ? [true, false, true] : [false]) {
    const before = current;
    await click(".quick-summary-cc");
    current = await waitFor(read, s => !s.paused && s.time > before.time + 0.45 &&
      (captioned ? matches(s, on) : s.full && s.disabled && !s.enabled),
      "Clicking CC should keep playback running with the expected caption state.");
    assert.equal(current.url, inline.url);
    assert.equal(current.muted, before.muted);
    assert.equal(current.preference, before.preference, "Preserve the normal watch-page preference.");
  }
  if (captioned) {
    await checkCaptionLayout(feed);
    await checkPreviewFinish({ feed, click, waitFor, url: inline.url });
  } else {
    await click(".quick-summary-fullscreen");
  }
  await waitFor(read, s => !s.full && !s.button && !s.pinned && !s.playing,
    "Exit full screen should stop playback and remove the preview.");
  if (captioned) {
    await click(thumb + '[href^="' + path + '"]', true);
    await waitFor(read, s => s.pinned && !s.paused && s.time > 0.8 && !s.enabled,
      "A new preview must reset CC even after the last one ended with CC on");
    await click(".quick-summary-fullscreen");
    await waitFor(read, s => matches(s, false) && s.preference === preference, "CC starts off again");
    await click(".quick-summary-fullscreen");
  }
  console.log(path, captioned ? "CC default off, on, off, on and reset" : "CC unavailable", "passed with uninterrupted playback.");
  await chrome.send("Target.closeTarget", { targetId: feed.targetId });
}

const chrome = await launch();
try {
  await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] ?? "extension") });
  await checkPreview(chrome, "me+at+the+zoo+jawed", "/watch?v=jNQXAC9IVRw", true);
  await checkPreview(chrome, "shorts+how+to+learn+english+pronunciation", "/shorts/HaD1oFfGWL8", true);
  await checkPreview(chrome, "shorts+wildlife", null, false);
} finally {
  await chrome.close();
}
