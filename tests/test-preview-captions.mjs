import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { checkPreviewFinish } from "./check-preview-finish.mjs";
import { checkCaptionSize } from "./check-caption-layout.mjs";
import { launch, page } from "./chrome-test.mjs";

async function waitFor(read, matches, message) {
  const deadline = Date.now() + 45000;
  let state;
  do {
    state = await read();
    if (matches(state)) return state;
    await pause(150);
  } while (Date.now() < deadline);
  assert.fail(message + " " + JSON.stringify(state));
}

// The Shorts shelf rotates. Verify track availability independently of
// the preview's CC button before choosing a playable fixture.
async function findShort(chrome, feed, captioned) {
  const override = captioned ? process.env.QUICK_SUMMARY_CC_SHORT : process.env.QUICK_SUMMARY_NO_CC_SHORT;
  if (override) return "/shorts/" + override;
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
      if (meta.state === "OK" && meta.id === id && meta.seconds > (captioned ? 12 : 5) &&
          (meta.tracks > 0) === captioned) return "/shorts/" + id;
    } finally {
      await chrome.send("Target.closeTarget", { targetId: watch.targetId });
    }
  }
  assert.fail("No playable Short " + (captioned ? "with" : "without") + " captions in this shelf.");
}

async function checkPreview(chrome, query, path, captioned) {
  const feed = await page(chrome, "https://www.youtube.com/results?search_query=" + query);
  await feed.command("Emulation.setDeviceMetricsOverride", {
    width: 1340, height: 980, deviceScaleFactor: 1, mobile: false
  });
  if (!path) path = await findShort(chrome, feed, captioned);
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
    const cues = host?.querySelector(".ytp-caption-window-container");
    const size = host?.querySelector(".quick-summary-caption-size");
    const settings = localStorage.getItem("yt-player-caption-persistence");
    return {
      url: location.href, full: !!document.fullscreenElement, pinned: !!host,
      expandedTools: !!host?.querySelector(".quick-summary-quality"),
      percent: Number(size?.value), sizeDisabled: size?.disabled,
      playing: [...document.querySelectorAll("ytd-video-preview video")].some(v => !v.paused),
      time: media?.currentTime, paused: media?.paused, muted: media?.muted,
      ad: player?.classList.contains("ad-showing"), enabled: player?.isSubtitlesOn?.(),
      count: [...(host?.querySelectorAll(".quick-summary-cc,.quick-summary-captions,.ytmClosedCaptioningButtonButton,.ytp-subtitles-button") ?? [])]
        .filter(b => b.checkVisibility({checkVisibilityCSS:true}) && b.getBoundingClientRect().width > 0).length,
      button: cc?.checkVisibility() ? cc.textContent : undefined,
      pressed: cc?.getAttribute("aria-pressed"), disabled: cc?.disabled,
      cuesVisible: !!cues && getComputedStyle(cues).visibility === "visible",
      preference: settings && JSON.parse(settings).data
    };
  }).toString() + ")()");

  const short = path.startsWith("/shorts/");
  const thumb = short ? "a.shortsLockupViewModelHostEndpoint" : "a#thumbnail";
  const preference = (await read()).preference;
  await click(thumb + '[href^="' + path + '"]', true);
  const inline = await waitFor(read, s => !s.paused && s.time > 0.8 && !s.ad, "Preview should play " + path);
  assert.equal(inline.enabled, false, "Start the thumbnail with captions off.");
  assert.equal(inline.preference, preference, "Leave watch-page captions alone.");
  const matches = (s, on, full) => s.full === full && s.expandedTools === full && s.button === "CC" && s.count === 1 &&
    s.disabled === !captioned && s.sizeDisabled === s.disabled && s.enabled === on && s.pressed === (captioned ? String(on) : null) &&
    (!captioned || s.cuesVisible === on);
  const toggle = async (on, full) => {
    const before = await read();
    await click(".quick-summary-cc");
    // A timeupdate used to undo the native CC click in the tile.
    const current = await waitFor(read, s => !s.paused && s.time > before.time + 0.55 && matches(s, on, full),
      "CC should stay " + (on ? "on" : "off") + (full ? " in full screen" : " in the thumbnail"));
    assert.equal(current.url, inline.url);
    assert.equal(current.muted, before.muted);
    assert.equal(current.preference, preference, "Preserve the watch-page preference.");
  };
  await waitFor(read, s => matches(s, false, false), "One tile button should reflect caption availability");
  for (const on of captioned ? [true, false, true] : [false]) await toggle(on, false);
  if (captioned) {
    await feed.evaluate('document.querySelector("ytd-video-preview[data-quick-summary-next] video").currentTime = 5');
    await waitFor(read, s => s.time > 5.4 && matches(s, true, false), "Keep CC on through a tile seek");
    // The regular video changes both sizes. The next tab must inherit
    // them independently, even when it plays a Short.
    await checkCaptionSize(feed, short ? 200 : 150, short ? "Home" : "End", short ? 75 : 200);
    await waitFor(read, s => s.playing && matches(s, true, false), "Keep playing after tile resize");
  }
  await click(".quick-summary-fullscreen");
  await waitFor(read, s => matches(s, captioned, true), "Carry the tile CC choice into full screen");
  for (const on of captioned ? [false, true] : [false]) await toggle(on, true);
  if (captioned) {
    await checkCaptionSize(feed, short ? 125 : 100, short ? "End" : "ArrowRight", short ? 200 : 125);
    await waitFor(read, s => s.playing && matches(s, true, true), "Keep playing after full-screen resize");
    await checkPreviewFinish({ feed, click, waitFor, url: inline.url });
  } else {
    await click(".quick-summary-fullscreen");
  }
  await waitFor(read, s => !s.full && !s.button && !s.pinned && !s.playing,
    "Exit full screen should stop playback and remove the preview.");
  if (captioned) {
    await click(thumb + '[href^="' + path + '"]', true);
    await waitFor(read, s => s.pinned && !s.paused && s.time > 0.8 && !s.enabled && s.percent === (short ? 75 : 200),
      "A new tile must reset CC and keep the tile size");
    await click(".quick-summary-fullscreen");
    await waitFor(read, s => matches(s, false, true) && s.preference === preference && s.percent === (short ? 200 : 125),
      "CC starts off again with the saved full-screen size");
    await click(".quick-summary-fullscreen");
  }
  console.log(path, captioned ? "Tile CC, seek, separate sizes, full screen and reset" : "CC unavailable in both views", "passed with uninterrupted playback.");
  await chrome.send("Target.closeTarget", { targetId: feed.targetId });
}

const chrome = await launch();
try {
  await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] ?? "extension") });
  await checkPreview(chrome, "me+at+the+zoo+jawed", "/watch?v=jNQXAC9IVRw", true);
  await checkPreview(chrome, "shorts+how+to+learn+english+pronunciation", null, true);
  await checkPreview(chrome, "shorts+wildlife", null, false);
} finally {
  await chrome.close();
}
