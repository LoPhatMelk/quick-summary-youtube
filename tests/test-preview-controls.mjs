import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { checkFullscreenControls, press } from "./check-fullscreen-controls.mjs";
import { launch, page } from "./chrome-test.mjs";

const path = resolve(process.argv[2] ?? "extension");
process.env.QUICK_SUMMARY_TEST_PROFILE ||= "preview-controls";
async function wait(read, matches, label) {
  const deadline = Date.now() + 15000;
  let value;
  do {
    value = await read();
    if (matches(value)) return value;
    await pause(110);
  } while (Date.now() < deadline);
  assert.fail(label + " " + JSON.stringify(value));
}

let chrome = await launch();
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path });
  const url = "chrome-extension://" + id + "/panel.html";
  const panel = await page(chrome, url);
  const keys = await panel.evaluate("chrome.storage.local.getKeys()");
  await panel.evaluate("chrome.storage.local.remove(" + JSON.stringify(keys.filter(k => k.startsWith("later:"))) + ")");
  const saved = [];
  for (const short of [false, true]) {
    const feed = await page(chrome, "https://www.youtube.com/results?search_query=" +
      (short ? "shorts+wildlife" : "me+at+the+zoo+jawed"));
    await feed.command("Emulation.setDeviceMetricsOverride", {
      width: 1340, height: 980, deviceScaleFactor: 1, mobile: false
    });
    await chrome.send("Target.activateTarget", { targetId: feed.targetId });
    const getPoint = (selector, fraction = 0.5, scroll = false) => wait(() => feed.evaluate(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)});
      if (!target) return;
      if (${scroll}) target.scrollIntoView({block:"center",inline:"center"});
      const r = target.getBoundingClientRect();
      const thumb = parseFloat(getComputedStyle(target).getPropertyValue("--qs-thumb")) || 0;
      const x = r.left + thumb / 2 + (r.width - thumb) * ${fraction}, y = r.top + r.height / 2;
      if (r.width > 10 && target.contains(document.elementFromPoint(x, y))) return {x, y};
    })()`), Boolean, "Control must be clickable: " + selector);
    const mouse = (type, point, button = "left") => feed.command("Input.dispatchMouseEvent", {
      type, button, ...point, clickCount: 1, buttons: type === "mouseReleased" ? 0 : button === "left" ? 1 : 2
    });
    const click = async (selector, button = "left", scroll = false) => {
      const point = await getPoint(selector, 0.5, scroll);
      await mouse("mousePressed", point, button);
      await mouse("mouseReleased", point, button);
    };
    const drag = async (selector, fraction) => {
      await mouse("mousePressed", await getPoint(selector, 0.15));
      const to = await getPoint(selector, fraction);
      await mouse("mouseMoved", to);
      await mouse("mouseReleased", to);
    };
    const anchor = short ? 'ytm-shorts-lockup-view-model a.shortsLockupViewModelHostEndpoint[href^="/shorts/"]:not(.shortsLockupViewModelHostOutsideMetadataEndpoint)'
      : 'a#thumbnail[href*="jNQXAC9IVRw"]';
    await getPoint(anchor, 0.5, true);
    await pause(500);
    const href = await feed.evaluate("document.querySelector(" + JSON.stringify(anchor) + ").href");
    const videoId = short ? new URL(href).pathname.split("/")[2] : "jNQXAC9IVRw";
    const originalUrl = await feed.evaluate("location.href");
    const active = "ytd-video-preview[data-quick-summary-next]";
    const read = () => feed.evaluate(`(() => {
      const p = document.querySelector("ytd-video-preview[data-quick-summary-next]");
      const v = p?.querySelector("video");
      return { playing: !!v && !v.paused, volume: v?.volume, muted: v?.muted, time: v?.currentTime,
        duration: v?.duration, seek: p?.querySelector(".quick-summary-seek")?.valueAsNumber,
        level: p?.querySelector(".quick-summary-volume")?.valueAsNumber, url: location.href,
        visible: !!p?.querySelector(".quick-summary-playback")?.checkVisibility({checkVisibilityCSS:true}) };
    })()`);
    // Headless Chrome does not expose its browser menu. Send a trusted right click
    // and call the same save handler with the link hit by the contextmenu event.
    const save = async (selector, duplicate) => {
      await feed.evaluate(`window.addEventListener("contextmenu", event => {
        window.hitLink = event.target.closest("a[href]")?.href;
      }, {once:true,capture:true})`);
      await click(selector, "right", selector === anchor);
      const linkUrl = await feed.evaluate("window.hitLink");
      assert.ok(linkUrl?.includes(videoId), "The right-click target must be the selected video link");
      await panel.evaluate(`(async () => {
        const {saveForLater} = await import(chrome.runtime.getURL("saved.js"));
        const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
        await saveForLater({linkUrl:${JSON.stringify(linkUrl)}}, tab);
      })()`);
      const notice = await feed.evaluate('document.querySelector(".quick-summary-saved-notice")?.textContent');
      assert.match(notice ?? "", duplicate ? /Already saved/ : /Saved for later/);
      const item = await panel.evaluate(`chrome.storage.local.get("later:${videoId}").then(d => d["later:${videoId}"])`);
      assert.equal(item.short, short);
      assert.ok(item.title && (short || item.title === "Me at the zoo"), JSON.stringify(item));
      if (!duplicate) saved.unshift({ videoId, short, title: item.title });
      assert.equal(await panel.evaluate('document.querySelectorAll("#saved-list li").length'), saved.length);
    };
    if (!short) await save(anchor, false);
    await click(anchor, "left", true);
    const initial = await wait(read, s => s.playing && s.visible && s.duration > 4 && s.time > 0.25 && !s.muted,
      "The small player should be ready");
    await drag(".quick-summary-volume", 0.38);
    await pause(520);
    const adjusted = await read();
    assert.ok(adjusted.playing && !adjusted.muted && Math.abs(adjusted.volume - 0.38) < 0.04,
      "Volume must stay set during playback " + JSON.stringify(adjusted));
    await click(".quick-summary-mute");
    await pause(400);
    const quiet = await read();
    assert.ok(quiet.playing && quiet.muted && quiet.level === 0, JSON.stringify(quiet));
    await click(".quick-summary-mute");
    await wait(read, s => s.playing && !s.muted && s.level === adjusted.level, "Restore volume after mute");
    for (const fraction of [0.62, 0.18]) {
      await drag(".quick-summary-seek", fraction);
      const target = initial.duration * fraction;
      const sought = await wait(read, s => s.playing && Math.abs(s.time - target) < 1.5 && Math.abs(s.seek - target) < 1.5,
        "Seek to " + fraction);
      assert.equal(sought.url, originalUrl);
      assert.equal(sought.level, adjusted.level);
      await wait(read, s => s.playing && s.time > sought.time + 0.25, "Playback should continue after seeking");
    }
    await save(active + " video", !short);
    assert.equal((await read()).playing, true);
    assert.equal(await panel.evaluate("document.querySelectorAll('#queue .card').length"), 0);
    await click(active + " video");
    await wait(read, s => !s.playing && !s.visible && s.url === originalUrl, "Click to stop without leaving feed");
    await click(anchor, "left", true);
    await wait(read, s => s.playing && s.visible && s.time > 0.25 && !s.muted, "Reopen preview");
    // A YouTube page can keep a watch player behind the inline player.
    // No part of Enter may reach a second page shortcut or reactivate the link.
    await feed.evaluate(`window.backgroundKeys = [];
      for (const type of ["keydown", "keypress", "keyup"]) {
        window.addEventListener(type, event => {
          if (event.key === "Enter") window.backgroundKeys.push(event.type);
        }, true);
      }`);
    await press(feed, "Enter");
    await wait(read, s => !s.playing && s.visible && s.url === originalUrl, "Enter should pause in place");
    await press(feed, "Enter");
    await wait(read, s => s.playing && s.visible && s.url === originalUrl, "Enter should resume in place");
    await checkFullscreenControls({ feed, read, click, drag, wait });
    assert.deepEqual(await feed.evaluate("window.backgroundKeys"), [], "Keep Enter away from the page player");
    await chrome.send("Target.closeTarget", {targetId: feed.targetId});
    console.log(short ? "Short" : "Video", videoId, "volume, mute, seeking both ways, saving and stop passed.");
  }
  await chrome.close();
  chrome = await launch();
  assert.equal((await chrome.send("Extensions.loadUnpacked", { path })).id, id);
  const reopened = await page(chrome, url);
  await wait(() => reopened.evaluate("document.querySelectorAll('#saved-list li').length"),
    length => length === 2, "Saved list should survive Chrome restart");
  await reopened.evaluate('document.querySelector("#show-saved").click()');
  const rows = await reopened.evaluate(`[...document.querySelectorAll("#saved-list a")].map(a =>
    [a.querySelector("strong").textContent, a.href, a.checkVisibility()])`);
  assert.deepEqual(rows, saved.map(s => [s.title,
    "https://www.youtube.com/" + (s.short ? "shorts/" : "watch?v=") + s.videoId, true]));
  await reopened.evaluate('document.querySelector("#saved-list button").click()');
  await wait(() => reopened.evaluate('document.querySelector("#saved-count").textContent'), n => n === "1", "Remove one");
  assert.equal(await reopened.evaluate('document.querySelector("#saved-list strong").textContent'), saved[1].title);
  await reopened.evaluate('document.querySelector("#saved-list button").click()');
  await wait(() => reopened.evaluate('document.querySelector("#saved-empty").checkVisibility()'), Boolean, "Empty list");
  console.log("Saved titles and clean links survived restart. Removal kept the other item intact.");
} finally {
  await chrome.close();
}
