import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";

// The YouTube feed must keep its scroll position. A second audio stream in
// that tab is also a failure, even if the new tab opens the right video.
export async function checkOpenVideo(chrome, feed, click, href) {
  const expected = new URL(href);
  const targets = async () => (await chrome.send("Target.getTargets")).targetInfos;
  const previous = new Set((await targets()).map(t => t.targetId));
  const state = () => feed.evaluate(`({
    url: location.href, scroll: scrollY, full: !!document.fullscreenElement,
    pinned: !!document.querySelector("ytd-video-preview[data-quick-summary-next]"),
    playing: [...document.querySelectorAll("ytd-video-preview video")].some(video => !video.paused)
  })`);
  const before = await state();
  assert.ok(before.pinned && before.playing);
  await click();
  let opened, after;
  for (let i = 0; i < 60; i++) {
    await pause(150);
    const fresh = (await targets()).filter(t => t.type === "page" && !previous.has(t.targetId));
    assert.ok(fresh.length <= 1, "Open video must open at most one new tab.");
    if (fresh.length) {
      const actual = new URL(fresh[0].url);
      if (actual.origin === expected.origin && actual.pathname === expected.pathname &&
          actual.searchParams.get("v") === expected.searchParams.get("v")) opened = fresh[0];
    }
    after = await state();
    if (opened && !after.full && !after.playing && !after.pinned) break;
  }
  assert.ok(opened, "A new tab must open the selected YouTube URL.");
  assert.equal(after.url, before.url);
  assert.ok(!after.full && !after.playing && !after.pinned, JSON.stringify(after));
  assert.ok(Math.abs(after.scroll - before.scroll) < 3, "Feed moved. " + JSON.stringify({ before, after }));
  await chrome.send("Target.closeTarget", { targetId: opened.targetId });
  await chrome.send("Target.activateTarget", { targetId: feed.targetId });
  console.log("Open video from", before.full ? "full screen" : "the thumbnail",
    "opened a new tab, stopped playback, and preserved the feed.");
}
