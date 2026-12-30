import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";
import { press } from "./check-fullscreen-controls.mjs";

async function waitFor(read, match, label) {
  const end = Date.now() + 18000;
  let result;
  do {
    result = await read();
    if (match(result)) return result;
    await pause(100);
  } while (Date.now() < end);
  assert.fail(label + " " + JSON.stringify(result));
}

async function check(chrome, short) {
  const query = short ? "shorts+how+to+learn+english+pronunciation" : "technology+connections+humidifier";
  const feed = await page(chrome, "https://www.youtube.com/results?search_query=" + query);
  await feed.command("Emulation.setDeviceMetricsOverride", {
    width: 1340, height: 980, deviceScaleFactor: 1, mobile: false
  });
  const point = async (selector, fraction = .5, index = 0, scroll = false) => waitFor(() =>
    feed.evaluate(`(() => {
      const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return {missing:true};
      if (${scroll}) el.scrollIntoView({block:"center", inline:"center"});
      const r = el.getBoundingClientRect();
      const thumb = parseFloat(getComputedStyle(el).getPropertyValue("--qs-thumb")) || 0;
      const x = r.x + thumb / 2 + (r.width - thumb) * ${fraction}, y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x,y);
      if (r.width && el.contains(hit)) return {x,y};
      return {blocked:true, hit:hit?.tagName, cls:hit?.className, x,y, width:r.width, full:!!document.fullscreenElement};
    })()`), p => !p.missing && !p.blocked, "Missing " + selector);
  const click = async (selector, index, scroll) => {
    const p = await point(selector, .5, index, scroll);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await feed.command("Input.dispatchMouseEvent", { type, button:"left", clickCount:1, ...p });
    }
  };
  const move = p => feed.command("Input.dispatchMouseEvent", { type:"mouseMoved", ...p });
  const read = () => feed.evaluate(`(() => {
    const h = document.querySelector("ytd-video-preview[data-quick-summary-next]");
    if (!h) return {};
    const player = h.querySelector("#inline-preview-player"), v = h.querySelector("video");
    const tip = h.querySelector(".quick-summary-time-tooltip");
    const img = tip.querySelector("img"), box = tip.getBoundingClientRect();
    const frame = tip.querySelector(".quick-summary-seek-frame").getBoundingClientRect();
    const seek = h.querySelector(".quick-summary-seek").getBoundingClientRect();
    const rect = img?.getBoundingClientRect();
    const levels = player.getNumberOfStoryboardLevels?.();
    return {
      levels, duration:v.duration, time:v.currentTime, paused:v.paused, muted:v.muted,
      full:!!document.fullscreenElement, visible:box.width > 0, stamp:tip.textContent,
      fits:box.left >= seek.left - 1 && box.right <= seek.right + 1 &&
        box.top >= h.getBoundingClientRect().top && box.bottom < seek.top,
      image:!!img?.naturalWidth && frame.width > 0 && frame.height > 0,
      column:frame.width ? Math.round((frame.left - rect.left) / frame.width) : null,
      row:frame.height ? Math.round((frame.top - rect.top) / frame.height) : null,
      path:img?.src ? new URL(img.src).pathname : null
    };
  })()`);
  const thumb = short ?
    'ytm-shorts-lockup-view-model a.shortsLockupViewModelHostEndpoint[href^="/shorts/"]:not(.shortsLockupViewModelHostOutsideMetadataEndpoint)' :
    'a#thumbnail[href*="oHeehYYgl28"]';
  // Shorts rotate and some have no timeline images. Use the first playable
  // example with a storyboard, without assuming a specific Short stays listed.
  for (let index = 0; index < (short ? 5 : 1); ++index) {
    await click(thumb, index, true);
    const state = await waitFor(read, s => s.time > .65 && !s.paused, "Start a preview");
    if (state.levels && state.duration > 10) break;
    await click("ytd-video-preview[data-quick-summary-next] video");
    await waitFor(read, s => s.time === undefined, "Release the previous preview");
  }
  assert.ok((await read()).levels, "Need a preview with YouTube timeline images");
  if (!(await read()).muted) await click(".quick-summary-mute");
  const start = await waitFor(read, s => s.muted, "Mute the preview");
  const rail = ".quick-summary-seek";
  const hover = async fraction => {
    const pos = await point(rail, fraction);
    await move(pos);
    const expected = await feed.evaluate(`(() => {
      const p = document.querySelector("ytd-video-preview[data-quick-summary-next] #inline-preview-player");
      const level = p.getNumberOfStoryboardLevels() - 1;
      const t = ${fraction} * ${start.duration};
      const cell = p.getStoryboardFrame(p.getStoryboardFrameIndex(t, level), level);
      return {column:cell.column, row:cell.row, path:new URL(cell.url).pathname};
    })()`);
    const frame = await waitFor(read, s => s.visible && s.image && s.path === expected.path &&
      s.row === expected.row && s.column === expected.column, "Wrong storyboard cell " + JSON.stringify(expected));
    const stamp = frame.stamp.split(":").reduce((n, part) => n * 60 + Number(part), 0);
    assert.ok(Math.abs(stamp - fraction * start.duration) <= 1, JSON.stringify(frame));
    assert.ok(frame.muted && frame.fits, JSON.stringify(frame));
    return pos;
  };
  for (const full of [false,true]) {
    if (full) {
      await click(".quick-summary-fullscreen");
      await waitFor(read, s => s.full, "Expand the preview");
      await press(feed, "Enter");
      await waitFor(read, s => s.paused, "Pause in full screen");
    }
    const before = await read();
    const started = Date.now();
    console.log(short ? "Short" : "Video", full ? "expanded" : "tile", before.duration, "seconds");
    await hover(0);
    for (const fraction of [.79, .11, .52]) await move(await point(rail, fraction));
    await hover(1);
    const middle = await hover(.42);
    await move({x:middle.x, y:middle.y - 45});
    await pause(350);
    const after = await read();
    assert.ok(!after.visible && !after.image && after.muted);
    if (full) assert.ok(after.paused && Math.abs(after.time - before.time) < .1, "Hover must preserve pause");
    else assert.ok(!after.paused && after.time > before.time && after.time - before.time <
      (Date.now() - started) / 1000 + .4, "Hover must not seek or pause");
  }
  // Simulate a missing storyboard in this disposable test tab after a successful hover.
  await feed.evaluate('document.fullscreenElement.querySelector("#inline-preview-player").getNumberOfStoryboardLevels = () => 0');
  await move(await point(rail,.25));
  const fallback = await waitFor(read, s => s.visible && !s.image && !s.path, "Remove the old image");
  assert.match(fallback.stamp, /\d+:\d\d/);
  await click(".quick-summary-fullscreen");
  await waitFor(read, s => s.time === undefined, "Exit should remove the popup");
  await chrome.send("Target.closeTarget", {targetId:feed.targetId});
  console.log(short ? "Short" : "Video", "real timeline frames, edges, rapid sweeps, exit, playback, pause and fallback passed.");
}

const chrome = await launch();
try {
  await chrome.send("Extensions.loadUnpacked", {path:resolve(process.argv[2] ?? "extension")});
  await check(chrome, false);
  await check(chrome, true);
} finally {
  await chrome.close();
}
