import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";

export async function press(feed, key) {
  const code = { Enter: 13, ArrowLeft: 37, ArrowRight: 39, End: 35, Home: 36 }[key];
  for (const type of ["keyDown", "keyUp"]) {
    const text = type === "keyDown" && key === "Enter" ? "\r" : undefined;
    await feed.command("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, text });
  }
}

async function checkSkips({ feed, read, click, wait }, paused) {
  const picture = "ytd-video-preview:fullscreen video";
  const expectPause = async (time, label) => {
    const result = await wait(read, s => s.visible && !s.playing && Math.abs(s.time - time) < 0.12 &&
      Math.abs(s.seek - time) <= 0.51, label);
    assert.equal(result.url, paused.url);
    assert.equal(result.muted, paused.muted);
  };
  await press(feed, "ArrowLeft");
  await expectPause(Math.max(0, paused.time - 10), "Left Arrow clamps at the beginning");
  if (paused.duration > 12 && paused.time < 10) {
    await press(feed, "ArrowRight");
    await expectPause(10, "Right Arrow skips exactly once");
    await click(".quick-summary-back");
    await expectPause(0, "Back 10 seconds");
    await click(".quick-summary-forward");
    await expectPause(10, "Forward 10 seconds");
    await feed.evaluate('document.querySelector(".quick-summary-seek").focus()');
    await press(feed, "ArrowLeft");
    await expectPause(0, "Skip with timeline focus without a second native step");
  }
  await feed.evaluate('document.fullscreenElement.querySelector("video").currentTime = ' + paused.time);
  await expectPause(paused.time, "Restored position while paused");
  await click(picture);
  await wait(read, s => s.playing && s.time > paused.time + 0.25 && s.time < paused.time + 2,
    "Clicking the picture again should resume at the same point");
  console.log("Full-screen skip buttons and arrow keys passed for", paused.duration, "seconds.");
}

export async function checkFullscreenControls({ feed, read, click, drag, wait }) {
  const screen = () => feed.evaluate(`(() => {
    const h = document.fullscreenElement;
    if (!h) return {};
    const box = cls => h.querySelector(".quick-summary-" + cls)?.getBoundingClientRect();
    const menu = h.querySelector(".quick-summary-quality");
    const v = h.querySelector("video");
    const p = h.querySelector("#inline-preview-player");
    const cc = h.querySelector(".quick-summary-cc");
    const captions = h.querySelector(".ytp-caption-window-container")?.getBoundingClientRect();
    const seek = box("seek");
    const actions = box("preview-actions"), tools = box("tools");
    const exit = box("fullscreen"), open = box("open-video");
    const back = box("back"), forward = box("forward");
    return {
      bars: [actions, tools, exit, open, box("mute"), box("cc")].map(r => r && [r.x, r.y, r.width, r.height]),
      matchingBars: actions && tools && exit && open && cc &&
        actions.height === tools.height && Math.abs(actions.width - tools.width) < 0.1 &&
        actions.top === tools.top && actions.right < tools.left && Math.abs(exit.width - open.width) < 0.1 &&
        exit.height === box("mute").height && open.height === box("cc").height &&
        [...h.querySelectorAll(".quick-summary-preview-actions > *")].every(el => el.scrollWidth <= el.clientWidth),
      enabled: menu && !menu.disabled, selected: menu?.value,
      offered: [...(menu?.options || [])].map(o => o.value),
      choices: p?.getAvailableQualityData?.()?.filter(q => q.isPlayable !== false).map(q => q.quality),
      current: p?.getPlaybackQuality?.(), size: Math.min(v?.videoWidth, v?.videoHeight),
      playing: v && !v.paused && v.readyState >= 2, muted: v?.muted, time: v?.currentTime,
      speakerSize: box("mute")?.width, ccSize: box("cc")?.width, volumeWidth: box("volume")?.width,
      skipsClear: forward && back && back.width >= 44 && forward.height >= 44 &&
        back.right < forward.left && back.left > box("time").right &&
        back.top >= seek.bottom && forward.bottom <= innerHeight && forward.right <= innerWidth,
      timelineClear: seek && innerHeight - seek.bottom >= 32 &&
        box("time")?.top >= seek.bottom && (!captions || captions.bottom <= seek.top),
      ccEnabled: p?.isSubtitlesOn?.(), ccAvailable: cc && !cc.disabled,
      stored: localStorage.getItem("yt-player-quality")
    };
  })()`);
  assert.equal(await feed.evaluate('!!document.querySelector(".quick-summary-skips")'), false);
  await click(".quick-summary-fullscreen");
  const layout = await wait(screen, s => s.enabled && s.playing && s.timelineClear,
    "The full-screen timeline must clear the captions and time label");
  assert.ok(layout.skipsClear, "Keep both skip buttons clear of the time and timeline");
  await press(feed, "Enter");
  await wait(read, s => s.visible && !s.playing, "Enter should pause the expanded preview");
  await press(feed, "Enter");
  await wait(read, s => s.visible && s.playing, "Enter should resume the expanded preview");
  assert.ok(layout.speakerSize >= 48 && layout.ccSize >= 48 && layout.volumeWidth > 100);
  assert.ok(layout.matchingBars, "Top controls should be aligned " + JSON.stringify(layout.bars));
  await click("ytd-video-preview:fullscreen video");
  const paused = await wait(read, s => !s.playing && s.visible, "Clicking the picture should pause");
  await pause(650);
  const held = await read();
  assert.ok(!held.playing && Math.abs(paused.time - held.time) < 0.1 && (await screen()).matchingBars,
    "Remain paused in full screen");
  await checkSkips({ feed, read, click, wait }, paused);
  if (layout.choices) assert.deepEqual(layout.offered, ["auto", ...new Set(layout.choices)]);
  if (layout.ccAvailable) assert.equal(layout.ccEnabled, false, "Default CC off in full screen");
  await drag(".quick-summary-volume", 0.57);
  const sound = await wait(read, s => s.playing && !s.muted && Math.abs(s.volume - 0.57) < 0.03,
    "Adjust full-screen volume");
  await click(".quick-summary-mute");
  await wait(read, s => s.playing && s.muted && s.level === 0, "Mute in full screen");
  await drag(".quick-summary-seek", 0.33);
  const before = await wait(screen, s => s.playing && s.muted && Math.abs(s.time - sound.duration * 0.33) < 1.4,
    "Seek in full screen while muted");
  const select = async key => {
    await feed.evaluate('document.querySelector(".quick-summary-quality").focus()');
    await press(feed, key);
  };
  const lowest = layout.offered.at(-1);
  await select("End");
  const changed = await wait(screen, s => s.selected === lowest && s.current === lowest &&
    s.playing && s.time >= before.time - 0.5 && s.size > 0, "Change real playback resolution and keep position");
  if (lowest === "tiny") assert.equal(changed.size, 144);
  assert.equal(changed.stored, layout.stored);
  assert.ok(changed.muted);
  await select("Home");
  await wait(screen, s => s.selected === "auto" && s.playing && s.time > changed.time + 0.3,
    "Continue in automatic quality");
  await pause(200);
  const final = await screen();
  assert.equal(final.stored, layout.stored, "Leave the normal YouTube quality preference intact");
  assert.ok(final.muted);
  if (layout.ccAvailable) assert.equal(final.ccEnabled, false, "Respect CC off after a seek and quality change");
  await click(".quick-summary-mute");
  await wait(read, s => s.playing && !s.muted && s.level === sound.level, "Restore previous full-screen volume");
  await click(".quick-summary-fullscreen");
  await wait(read, s => !s.playing && !s.visible, "Exit full screen must stop the preview");
  assert.ok(await feed.evaluate('![...document.querySelectorAll("ytd-video-preview video")].some(v=>!v.paused)'));
  await wait(() => feed.evaluate("!document.fullscreenElement"), Boolean, "Exit full screen");
  console.log("Full-screen layout, pause/resume, stop on exit, sound, seek, quality change to", changed.size + "p and Auto passed.");
}
