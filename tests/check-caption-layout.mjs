import assert from "node:assert/strict";
import { press } from "./check-fullscreen-controls.mjs";

// Signed-out previews can advertise a track without returning any text.
// Reproduce a top-anchored, oversized roll-up independently of cue timing.
export async function checkCaptionLayout(feed, percent) {
  const result = await feed.evaluate("(" + (() => {
    const full = !!document.fullscreenElement;
    const h = document.fullscreenElement ?? document.querySelector("ytd-video-preview[data-quick-summary-next]");
    const frame = h.getBoundingClientRect();
    const captions = document.createElement("div");
    captions.className = "ytp-caption-window-container";
    const box = document.createElement("div");
    box.className = "caption-window ytp-caption-window-top ytp-caption-window-rollup";
    box.style.cssText = "top:2%;left:50%;width:2400px;height:252px;margin-left:-1200px";
    const text = document.createElement("span");
    text.className = "captions-text";
    text.style.transform = "translateY(-252px)";
    for (const cue of ["One", "Two", "Three", "Four"]) {
      const line = document.createElement("span");
      line.className = "caption-visual-line";
      const segment = document.createElement("span");
      segment.className = "ytp-caption-segment";
      segment.style.cssText = "display:inline-block;font-size:108px";
      segment.textContent = cue;
      line.append(segment);
      text.append(line);
    }
    box.append(text);
    captions.append(box);
    h.append(captions);
    try {
      const b = box.getBoundingClientRect(), lines = text.getBoundingClientRect();
      const seek = h.querySelector(".quick-summary-seek").getBoundingClientRect();
      const visible = [...text.children].filter(el => {
        const r = el.getBoundingClientRect();
        return r.top >= lines.top - 1 && r.bottom <= lines.bottom + 1;
      }).map(el => el.textContent);
      return {
        full,
        base: full ? Math.min(28, Math.max(16, innerHeight * 0.0225)) : 13,
        centered: Math.abs(b.left + b.width / 2 - frame.left - frame.width / 2) < 2,
        nearBottom: full ? b.top > innerHeight * 0.65 && b.bottom < seek.top - 35 :
          b.bottom <= h.querySelector(".quick-summary-mute").getBoundingClientRect().top &&
          b.top > h.querySelector(".quick-summary-fullscreen").getBoundingClientRect().bottom,
        shown: box.checkVisibility({ checkVisibilityCSS: true }),
        font: parseFloat(getComputedStyle(text.lastChild.firstChild).fontSize),
        visible
      };
    } finally {
      captions.remove();
    }
  }).toString() + ")()");
  const expected = result.base * percent / 100;
  assert.ok(Math.abs(result.font - expected) < 0.02, "Expected " + expected + " px. " + JSON.stringify(result));
  assert.ok(result.centered && result.nearBottom && result.shown,
    "Place readable captions above the timeline " + JSON.stringify(result));
  assert.deepEqual(result.visible, ["Three", "Four"], "Keep the two latest rolling caption lines");
}

export async function checkCaptionSize(feed, start, key, end) {
  const menu = () => feed.evaluate(`(() => {
    const s = document.querySelector(".quick-summary-caption-size");
    const cc = document.querySelector(".quick-summary-cc");
    const r = s.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    const time = document.querySelector(".quick-summary-time");
    return {
      enabled: !s.disabled && cc.getAttribute("aria-pressed") === "true",
      reachable: hit === s && r.left >= cc.getBoundingClientRect().right - 1 &&
        r.width >= 28 && r.right <= innerWidth,
      readableTime: time.scrollWidth <= time.clientWidth + 1,
      choices: [...s.options].map(o => o.text), percent: Number(s.value)
    };
  })()`);
  const before = await menu();
  assert.ok(before.enabled && before.reachable && before.readableTime, JSON.stringify(before));
  assert.deepEqual(before.choices, ["75%", "100%", "125%", "150%", "175%", "200%"]);
  assert.equal(before.percent, start, "Restore the saved size for this view");
  await checkCaptionLayout(feed, start);
  await feed.evaluate('document.querySelector(".quick-summary-caption-size").focus()');
  await press(feed, key);
  const after = await menu();
  assert.equal(after.percent, end, "Honor the selected size");
  assert.ok(after.enabled && after.reachable, "Changing the size must keep CC on");
  await checkCaptionLayout(feed, end);
}
