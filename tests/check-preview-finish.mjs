import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { press } from "./check-fullscreen-controls.mjs";

export async function checkPreviewFinish({ feed, click, waitFor, url }) {
  const read = () => feed.evaluate(`(() => {
    const h = document.fullscreenElement;
    const v = h?.querySelector("video");
    const card = h?.querySelector(".quick-summary-finish > div")?.getBoundingClientRect();
    return {
      full: !!h, visible: h?.checkVisibility({ checkVisibilityCSS:true, checkOpacity:true }),
      time: v?.currentTime, duration: v?.duration, paused: v?.paused, ended: v?.ended, muted: v?.muted,
      controls: !!h?.querySelector(".quick-summary-playback")?.checkVisibility(),
      prompt: !!card, centered: card && Math.abs(card.x + card.width/2 - innerWidth/2) < 2 &&
        Math.abs(card.y + card.height/2 - innerHeight/2) < 2,
      path: location.href, scroll: scrollY,
      pinned: document.querySelectorAll("ytd-video-preview[data-quick-summary-next]").length,
      playing: [...document.querySelectorAll("ytd-video-preview video")].some(media => !media.paused)
    };
  })()`);
  await feed.evaluate('window.playedThumbnail = document.querySelector("a[data-quick-summary-next]"); true');
  if (!(await read()).muted) await click(".quick-summary-mute");
  const start = await waitFor(read, s => s.muted && s.full && s.playing, "Start muted");
  const finish = async (seconds, skip = false) => {
    await feed.evaluate(`(() => {
      const video = document.fullscreenElement.querySelector("video");
      video.currentTime = video.duration - ${seconds};
    })()`);
    if (skip) {
      await waitFor(read, s => s.playing && !s.prompt, "Playing before a skip to the end");
      await click(".quick-summary-forward");
    }
    const result = await waitFor(read, s => s.prompt && s.paused && s.visible && s.centered,
      "Keep the finished preview and its choices centered in full screen");
    assert.equal(result.controls, false, "Do not show a live timeline behind the prompt");
    if (skip) assert.ok(Math.abs(result.duration - result.time) < 0.1, "Clamp the skip at the final frame");
    else if (seconds > 1) assert.ok(result.ended, "Let the final frame play before offering replay");
    await pause(550);
    const held = await read();
    assert.ok(held.full && held.paused && held.prompt && held.path === url && !held.playing,
      "Wait for a choice instead of closing or restarting");
  };
  // Exercise both natural completion and YouTube retiring the player early
  // when seeking inside the final second, without synthesizing an ended event.
  for (const seconds of [2.4, 0.55]) {
    await finish(seconds);
    if (seconds === 2.4) await press(feed, "Enter");
    else await click(".quick-summary-replay");
    const replayed = await waitFor(read, s => s.full && s.visible && !s.paused && s.time > 0.3 &&
      s.controls && !s.prompt, "Replay should restart the visible player in full screen");
    assert.ok(replayed.time < 2 && replayed.muted && replayed.path === url, JSON.stringify(replayed));
  }
  await finish(4, true);
  await click(".quick-summary-exit");
  const stopped = await waitFor(read, s => !s.full && !s.pinned && !s.playing, "Exit should stop and return to feed");
  assert.equal(stopped.path, url);
  await waitFor(() => feed.evaluate('playedThumbnail?.isConnected && playedThumbnail.hasAttribute("data-quick-summary-watched")'),
    Boolean, "The finished preview should keep the original thumbnail and mark it Watched");
  assert.ok(Math.abs(stopped.scroll - start.scroll) < 3, "Keep scroll position");
  console.log("Centered prompt, natural end, final-second seek, Enter replay, skip to end and exit passed.");
}
