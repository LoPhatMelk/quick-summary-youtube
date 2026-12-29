import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

async function wait(read, label) {
  const end = Date.now() + 20000;
  do {
    const value = await read();
    if (value) return value;
    await pause(125);
  } while (Date.now() < end);
  assert.fail(label);
}

// Run with an isolated Chrome profile. A channel grid uses the same card
// renderer as Home without needing a signed-in recommendation history.
process.env.QUICK_SUMMARY_TEST_PROFILE ||= "test-fullscreen-feed";
const chrome = await launch();
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] ?? "extension") });
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  await panel.evaluate(`(async () => {
    const {id: windowId} = await chrome.windows.getCurrent();
    const queue = Array.from({length: 5}, (_,i) => {
      const id = "testrecap0" + i;
      return { id, windowId, requestId: id, result: { id, title: "Test recap " + i,
        summary: "Keep this card.", reason: "Test", verdict: "delivers", jump: null } };
    });
    await chrome.storage.session.set({["queue:" + windowId]: queue, ["view:" + windowId]: "recaps"});
    await chrome.storage.local.set({"later:testrecap00": {title:"A saved video", short:false, savedAt:1}});
  })()`);
  await wait(() => panel.evaluate('document.querySelectorAll("#queue .card").length === 5 && !!document.querySelector("#saved-list li")'),
    "Seed the recap and saved lists");
  // The first model check can add a setup button above the queue. Wait for
  // the banner before measuring the panel's original scroll position.
  await wait(() => panel.evaluate('document.querySelector("#status").hidden || document.querySelector("#status-title").textContent !== "Pick a video"'),
    "Wait for the extension panel to finish initialization");
  const panelState = () => panel.evaluate(`(async () => ({
    origin: performance.timeOrigin, scroll: scrollY, session: await chrome.storage.session.get(null),
    local: await chrome.storage.local.get(null), sameCards: window.originalCards.every(n => n.isConnected),
    recaps: document.querySelector("#queue").innerText
  }))()`);
  await panel.evaluate(`window.originalCards = Array.from(document.querySelectorAll("#queue .card, #saved-list li"));
    window.scrollTo(0, 275);`);
  for (const shorts of [false, true]) {
    const url = shorts ? "https://www.youtube.com/results?search_query=shorts+wildlife" :
      "https://www.youtube.com/@TechnologyConnections/videos";
    const feed = await page(chrome, url);
    const viewport = (width, height) => feed.command("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 1, mobile: false
    });
    await viewport(1100, 720);
    await chrome.send("Target.activateTarget", {targetId:feed.targetId});
    const selector = shorts ?
      'ytm-shorts-lockup-view-model a.shortsLockupViewModelHostEndpoint[href^="/shorts/"]:not(.shortsLockupViewModelHostOutsideMetadataEndpoint)' :
      'ytd-rich-grid-renderer a.ytLockupViewModelContentImage[href^="/watch"]';
    const index = shorts ? 1 : 25;
    await wait(() => feed.evaluate(`document.querySelectorAll('${selector}').length > ${index}`), "Load thumbnails");
    // Expose lazy ad slots before measuring. Expanding an ordinary search
    // page can resize those slots even without a preview or extension.
    if (shorts) {
      await viewport(3413, 1620);
      await pause(950);
      await viewport(1100, 720);
      await pause(900);
      // A second shelf can still have a 74 px placeholder immediately above
      // it. YouTube expands it on the next resize even in a browser without
      // the extension. Expose that region before recording any card positions.
      const lowerShelf = await feed.evaluate(`(() => {
        const shelves = document.querySelectorAll("grid-shelf-view-model");
        if (!shelves[1]) return false;
        const y = scrollY + shelves[1].getBoundingClientRect().top;
        window.scrollTo({ top: y - innerHeight * 0.65, behavior: "instant" });
        return true;
      })()`);
      if (lowerShelf) await pause(1200);
    }
    await feed.evaluate(`window.cards = () => Array.from(document.querySelectorAll('${selector}'));
      window.targetCard = cards()[${index}];
      targetCard.scrollIntoView({block:"center", inline:"center", behavior:"instant"});`);
    await pause(750);
    const videoId = await feed.evaluate(`window.original = cards();
      window.targetGrid = targetCard.closest("ytd-rich-grid-renderer");
      new URL(targetCard.href).searchParams.get("v") ?? targetCard.pathname.split("/")[2]`);
    const key = "watched:" + videoId;
    await panel.evaluate("chrome.storage.local.remove(" + JSON.stringify(key) + ")");
    await wait(() => feed.evaluate('!targetCard.hasAttribute("data-quick-summary-watched")'), "Clear test mark");
    const initialPanel = await panelState();
    const geometry = () => feed.evaluate(`(() => {
      const now = cards();
      return {url: location.href, origin: performance.timeOrigin, scroll: scrollY,
        sameCards: original.every((card, i) => now[i] === card),
        positions: original.map(a => {
          const r = a.getBoundingClientRect();
          return [a.href, ...[r.x,r.y,r.width,r.height].map(Math.round)];
        })};
    })()`);
    const before = await geometry();
    if (!shorts) assert.ok(before.scroll > 1000, "Test below the fold");
    const click = async target => {
      const point = await wait(() => feed.evaluate(`(() => {
        const e = ${target};
        if (!e) return;
        const r = e.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return e.contains(document.elementFromPoint(x,y)) && {x,y};
      })()`), "Click " + target);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await feed.command("Input.dispatchMouseEvent", { type, button:"left", clickCount:1, ...point });
      }
    };
    await click("targetCard");
    await wait(() => feed.evaluate('document.querySelector("ytd-video-preview[data-quick-summary-next] video")?.currentTime > 0.4'),
      "Play the selected thumbnail");
    const fullButton = 'document.querySelector(".quick-summary-fullscreen")';
    const gridWidth = () => feed.evaluate("targetGrid?.getBoundingClientRect().width");
    const width = await gridWidth();
    const heading = await feed.evaluate(`targetCard.closest("yt-lockup-view-model, ytm-shorts-lockup-view-model")
      .querySelector("h3, h4").innerText`);
    assert.ok(heading.trim());
    const title = ".quick-summary-preview-title";
    const checkTitle = async () => {
      const result = await feed.evaluate(`(() => {
        const h = document.fullscreenElement;
        const t = h.querySelector("${title}");
        const box = t.getBoundingClientRect();
        const bars = [...h.querySelectorAll(".quick-summary-preview-actions, .quick-summary-tools")];
        return {
          text: t.innerText, visible: t.checkVisibility({ checkVisibilityCSS: true }),
          centered: Math.abs(box.left + box.width / 2 - innerWidth / 2) < 1,
          clear: box.top >= 0 && box.bottom < 150 && bars.length === 2 && bars.every(el => {
            const r = el.getBoundingClientRect();
            return box.top >= r.bottom || box.left >= r.right || box.right <= r.left;
          }),
          passive: getComputedStyle(t).pointerEvents === "none"
        };
      })()`);
      assert.equal(result.text, heading.replace(/\s+/g, " ").trim(), "Show the selected card's title");
      assert.ok(result.visible && result.centered && result.clear && result.passive, JSON.stringify(result));
    };
    assert.equal(await feed.evaluate(`!!document.querySelector("${title}")`), false);
    await click(fullButton);
    await wait(() => feed.evaluate(`document.fullscreenElement?.querySelector("${title}")?.innerText`),
      "Show a title when entering full screen");
    await checkTitle();
    await viewport(3413, 1620);
    await pause(700);
    await checkTitle();
    if (!shorts) assert.equal(await gridWidth(), width, "Keep columns at the original width");
    assert.equal(await feed.evaluate('targetCard.hasAttribute("data-quick-summary-watched")'), false);
    await click(fullButton);
    await wait(() => feed.evaluate("!document.fullscreenElement"), "Leave full screen");
    // Exiting can precede the window returning to its previous size.
    await pause(75);
    await viewport(1100, 720);
    await wait(() => feed.evaluate(`targetCard.hasAttribute("data-quick-summary-watched") &&
      !document.querySelector("[data-quick-summary-hold],[data-quick-summary-next],.quick-summary-preview-title") &&
      ![...document.querySelectorAll("ytd-video-preview video")].some(v => !v.paused)`),
      "Stop the player, mark the card and release the grid");
    await pause(1000);
    const after = await geometry();
    assert.equal(after.scroll, before.scroll);
    assert.deepEqual(after, before, "Retain every existing card, in place, on the same page");
    const expected = structuredClone(initialPanel);
    expected.local[key] = true;
    assert.deepEqual(await panelState(), expected, "Only the selected Watched key may change");
    console.log(shorts ? "Short" : "Video", before.positions.length, "cards unchanged, scroll", before.scroll,
      "preserved. Title fits at both widths. Watched added. Recaps and saved list intact.");
    await chrome.send("Target.closeTarget", { targetId:feed.targetId });
  }
} finally {
  await chrome.close();
}
