
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkOpenVideo } from "./check-open-video.mjs";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

const checkAutomaticSound = !process.argv.includes("--muted-playback");
const knownShort = "/shorts/BK02LMdN2bY";
const requiredShort = process.env.QUICK_SUMMARY_SHORTS_TEST_ID && "/shorts/" + process.env.QUICK_SUMMARY_SHORTS_TEST_ID;
const selector = 'ytm-shorts-lockup-view-model a.shortsLockupViewModelHostEndpoint[href^="/shorts/"]';

async function waitFor(read, condition, message, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let state;
  do {
    state = await read();
    if (condition(state)) return state;
    await pause(175);
  } while (Date.now() < deadline);
  assert.fail(message + " " + JSON.stringify(state));
}

const chrome = await launch();
try {
  const path = resolve(process.argv[2] ?? "extension");
  const { version } = JSON.parse(await readFile(resolve(path, "manifest.json"), "utf8"));
  const updatedControls = version.localeCompare("1.1.21", "en", { numeric: true }) >= 0;
  await chrome.send("Extensions.loadUnpacked", { path });
  const feed = await page(chrome, "https://www.youtube.com/results?search_query=shorts+wildlife");
  await feed.command("Emulation.setDeviceMetricsOverride", {
    width: 1340, height: 980, deviceScaleFactor: 1, mobile: false
  });
  await chrome.send("Target.activateTarget", { targetId: feed.targetId });

  const paths = await waitFor(
    () => feed.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
      .filter(anchor => anchor.parentElement.data?.inlinePlayerData && anchor.getBoundingClientRect().height > 140)
      .map(anchor => anchor.getAttribute("href"))`),
    paths => paths.length >= 2 && (!requiredShort || paths.includes(requiredShort)),
    "YouTube must render two Shorts with native inline endpoints.", 25000
  );
  const first = paths.includes(requiredShort ?? knownShort) ? (requiredShort ?? knownShort) : paths[0];
  const second = paths.find(path => path !== first);
  const url = await feed.evaluate("location.href");

  const point = path => waitFor(() => feed.evaluate(`(() => {
    const anchor = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(link => link.getAttribute("href") === ${JSON.stringify(path)});
    if (!anchor) return null;
    anchor.scrollIntoView({ block: "center", inline: "center" });
    const { x, y, width, height } = anchor.getBoundingClientRect();
    const center = { x: x + width / 2, y: y + height / 2 };
    const target = document.elementFromPoint(center.x, center.y)?.closest(${JSON.stringify(selector)});
    return target === anchor ? center : null;
  })()`), Boolean, "The selected Shorts thumbnail must be visible and clickable: " + path);
  const move = point => feed.command("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  const click = async point => {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await feed.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...point });
    }
  };
  const read = () => feed.evaluate(`(() => {
    const preview = document.querySelector("ytd-video-preview[data-quick-summary-next]") ??
      document.querySelector("ytd-video-preview");
    const media = preview?.querySelector("video");
    const link = preview?.querySelector("a.ytdVideoPreviewMediaContainerLink");
    const source = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(anchor => anchor.getAttribute("href") === link?.getAttribute("href"));
    const bounds = preview?.getBoundingClientRect();
    const thumbnail = source?.getBoundingClientRect();
    return {
      url: location.href,
      visible: preview?.checkVisibility() ?? false,
      path: link?.getAttribute("href"),
      marker: preview?.dataset.quickSummaryNext,
      requestedThumbnail: document.querySelector("a[data-quick-summary-next]")?.getAttribute("href"),
      requestStatus: document.querySelector("a[data-quick-summary-next]")?.dataset.quickSummaryNext,
      playing: !!media && !media.paused,
      time: media?.currentTime,
      duration: media?.duration,
      muted: media?.muted,
      volume: media?.volume,
      audioBytes: media?.webkitAudioDecodedByteCount,
      ready: media?.readyState,
      error: media?.error?.code,
      fitsThumbnail: !!thumbnail && ["left", "top", "width", "height"]
        .every(key => Math.abs(bounds[key] - thumbnail[key]) < 2)
    };
  })()`);
  const playing = path => waitFor(read, state => (
    state.visible && state.playing && state.fitsThumbnail && state.path === path &&
    state.marker && (!checkAutomaticSound || (state.muted === false && state.volume > 0)) &&
    state.audioBytes > 0 && state.time > 0.35
  ), "Short must play inside its thumbnail with audio.");

  console.log("Checking Shorts", first, second);
  let firstPoint = await point(first);
  await move(firstPoint);
  await pause(1250);
  assert.equal((await read()).visible, false, "Hover alone must leave Shorts idle.");

  if (checkAutomaticSound) {
    await feed.evaluate(`(() => {
      const applyLateMute = (event) => {
        const video = event.target;
        if (!(video instanceof HTMLVideoElement) || !video.closest("ytd-video-preview[data-quick-summary-next]") ||
            video.muted || video.currentTime < 0.55) return;
        document.removeEventListener("timeupdate", applyLateMute, true);
        video.muted = true;
        document.documentElement.dataset.testLateMute = "applied";
      };
      document.addEventListener("timeupdate", applyLateMute, true);
      return true;
    })()`);
  }
  // YouTube can reposition lazy-loaded Shorts during the hover check.
  firstPoint = await point(first);
  await click(firstPoint);
  if (checkAutomaticSound) {
    const startup = await waitFor(read, state => state.visible,
      "A Shorts thumbnail click must open an in-place player.");
    await waitFor(async () => ({
      startup,
      applied: await feed.evaluate('document.documentElement.dataset.testLateMute'),
      playback: await read()
    }), state => state.applied === "applied", "The test must apply a late native mute after playback starts.");
  }
  const started = await playing(first);
  assert.equal(started.url, url);

  await move({ x: 24, y: 115 });
  const background = await page(chrome, "about:blank");
  await chrome.send("Target.activateTarget", { targetId: background.targetId });
  const sustainedTime = Math.max(started.time + 0.4, Math.min(3.3, started.duration - 0.3));
  await waitFor(read, state => (
    state.path === first && state.playing && state.time > sustainedTime &&
    (!checkAutomaticSound || (state.muted === false && state.volume > 0))
  ), "The Short must keep playing with sound when the pointer leaves and another tab is active.");
  await chrome.send("Target.activateTarget", { targetId: feed.targetId });

  await move(firstPoint);
  await click(firstPoint);
  await waitFor(read, state => !state.visible && !state.playing, "The second click must stop the Short.");
  await pause(1200);
  const stopped = await read();
  assert.equal(stopped.visible, false, "Keeping the pointer on the thumbnail must leave the Short stopped.");
  assert.equal(stopped.url, url);
  console.log("Shorts play with decoded audio and stop in place. Hovering and switching tabs behaved as expected.");

  await click(await point(second));
  await playing(second);
  if (checkAutomaticSound) {
    // A deliberate mute during startup must stop automatic sound recovery.
    for (const type of ["keyDown", "keyUp"]) {
      await feed.command("Input.dispatchKeyEvent", { type, key: "m", code: "KeyM", windowsVirtualKeyCode: 77 });
    }
    if (!updatedControls) await feed.evaluate(`(() => {
      const media = document.querySelector("ytd-video-preview[data-quick-summary-next] video");
      const nativePlayer = media.closest("#inline-preview-player");
      if (typeof nativePlayer?.mute === "function") nativePlayer.mute();
      if (!media.muted) media.muted = true;
    })()`);
    const deliberatelyMuted = await waitFor(read, state => state.path === second && state.playing && state.muted,
      "The user should be able to mute a playing Short.");
    if (updatedControls) {
      // Model a late native sound reset during startup, after the real M key.
      await feed.evaluate('document.querySelector("ytd-video-preview[data-quick-summary-next] video").muted = false');
    }
    await waitFor(read, state => state.path === second && state.playing && state.muted &&
      state.time > deliberatelyMuted.time + 0.5, "Automatic sound recovery must respect an intentional mute.");
  }
  await click(await point(first));
  assert.equal((await playing(first)).url, url);
  assert.equal(await feed.evaluate('document.querySelectorAll("a[data-quick-summary-next]").length'), 1);

  const open = await feed.evaluate(`(() => {
    const button = document.querySelector(".quick-summary-open-video");
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  // The hourly monitor also runs against the previous public build during review.
  if (updatedControls) {
    await checkOpenVideo(chrome, feed, () => click(open), new URL(first, url).href);
  } else {
    await click(open);
    await waitFor(() => feed.evaluate("location.pathname"), path => path === new URL(first, url).pathname,
      "Open video must go to the regular Shorts page.");
  }
  console.log("Switching and opening Shorts passed.");
} finally {
  await chrome.close();
}
