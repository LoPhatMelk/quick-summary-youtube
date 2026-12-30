import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

async function waitFor(read, matches, label) {
  const end = Date.now() + 20000;
  let state;
  do {
    state = await read();
    if (matches(state)) return state;
    await pause(120);
  } while (Date.now() < end);
  assert.fail(label + " " + JSON.stringify(state));
}

async function checkRefresh(chrome, panel, short) {
  const query = short ? "shorts+how+to+learn+english+pronunciation" : "technology+connections+humidifier";
  const feed = await page(chrome, "https://www.youtube.com/results?search_query=" + query);
  await feed.command("Emulation.setDeviceMetricsOverride", {
    width: 1340, height: 980, deviceScaleFactor: 1, mobile: false
  });
  const activate = tab => chrome.send("Target.activateTarget", { targetId:tab.targetId });
  await activate(feed);
  const thumb = short ?
    'ytm-shorts-lockup-view-model a.shortsLockupViewModelHostEndpoint[href^="/shorts/"]:not(.shortsLockupViewModelHostOutsideMetadataEndpoint)' :
    'ytd-video-renderer a#thumbnail[href^="/watch"]';
  const click = async selector => {
    const point = await waitFor(() => feed.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return;
      if (${selector === thumb}) el.scrollIntoView({block:"center", inline:"center", behavior:"instant"});
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (r.width && el.contains(document.elementFromPoint(x,y))) return {x,y};
    })()`), Boolean, "Missing " + selector);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await feed.command("Input.dispatchMouseEvent", {type, button:"left", clickCount:1, ...point});
    }
  };
  const read = () => feed.evaluate(`(() => {
    const tile = document.querySelector("ytd-video-preview[data-quick-summary-next]");
    return {
      url:location.href, origin:performance.timeOrigin, hidden:document.hidden,
      finished:window.refreshFinished, pinned:!!tile, time:tile?.querySelector("video")?.currentTime,
      controls:!!document.querySelector("[data-quick-summary-next],.quick-summary-playback,.quick-summary-preview-actions"),
      playing:[...document.querySelectorAll("ytd-video-preview video")].some(v => !v.paused),
      oldPlaying:!!window.originalVideo && !window.originalVideo.paused
    };
  })()`);
  const start = async () => {
    await click(thumb);
    return waitFor(read, s => s.pinned && s.playing && s.time > .5, "Start a thumbnail preview");
  };
  const stopped = s => !s.controls && !s.playing && !s.oldPlaying;
  const first = await start();
  await activate(panel);
  await waitFor(read, s => s.hidden && s.playing && s.time > first.time + .35, "Keep playing in a background tab");
  await activate(feed);
  await waitFor(read, s => !s.hidden && s.playing, "Return to the active tile");

  // Repeating a search replaces the cards without changing the document or URL.
  // Retain the old element so detaching it cannot make a playing video look stopped.
  await feed.evaluate(`window.originalVideo = document.querySelector("ytd-video-preview[data-quick-summary-next] video");
    window.addEventListener("yt-navigate-finish", () => window.refreshFinished = true, {once:true,capture:true});`);
  await click('button[aria-label="Search"]');
  const refreshed = await waitFor(read, s => s.finished, "Refresh the current YouTube feed");
  assert.equal(refreshed.origin, first.origin);
  assert.equal(refreshed.url, first.url);
  assert.ok(stopped(refreshed), "The old tile must stop before replacement " + JSON.stringify(refreshed));
  await pause(550);
  assert.ok(stopped(await read()), "A late pause handler must not restart the old tile");

  // Check the departing document too. An empty new document alone proves nothing.
  const second = await start();
  await feed.evaluate(`(() => {
    const video = document.querySelector("ytd-video-preview[data-quick-summary-next] video");
    window.addEventListener("pagehide", () => {
      sessionStorage.qsTileStopped = String(video.paused && !document.querySelector("[data-quick-summary-next]"));
    }, {once:true});
  })()`);
  await feed.command("Page.reload");
  await waitFor(() => read().catch(() => null), s => s && s.origin > second.origin, "Reload in Chrome");
  await waitFor(() => feed.evaluate(`!!document.querySelector(${JSON.stringify(thumb)})`), Boolean, "Reload the thumbnails");
  assert.equal(await feed.evaluate("sessionStorage.qsTileStopped"), "true", "Stop before leaving the old page");
  await pause(850);
  assert.ok(stopped(await read()), "Reload must leave the new feed idle");

  // YouTube may silently replace a card without navigation or scrolling.
  await start();
  await feed.evaluate(`window.originalVideo = document.querySelector("ytd-video-preview[data-quick-summary-next] video");
    document.querySelector("a[data-quick-summary-next]").remove();`);
  await waitFor(read, stopped, "Stop the detached preview");
  await pause(600);
  assert.ok(stopped(await read()), "A detached preview must stay stopped");
  assert.deepEqual(await panel.evaluate('chrome.storage.local.getKeys().then(keys => keys.filter(k => k.startsWith("watched:")))'), []);
  console.log(short ? "Short" : "Video", "background playback, same-URL refresh, replay on click, Chrome reload and removed thumbnail passed.");
  await chrome.send("Target.closeTarget", {targetId:feed.targetId});
}

const chrome = await launch();
try {
  const {id} = await chrome.send("Extensions.loadUnpacked", {path:resolve(process.argv[2] ?? "extension")});
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  await checkRefresh(chrome, panel, false);
  await checkRefresh(chrome, panel, true);
} finally {
  await chrome.close();
}
