import assert from "node:assert/strict";

// Signed-out previews can advertise a track without returning any text.
// Reproduce a top-anchored, oversized roll-up independently of cue timing.
export async function checkCaptionLayout(feed) {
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
  const readable = result.full ? result.font >= 16 && result.font <= 28 : result.font >= 12 && result.font <= 15;
  assert.ok(result.centered && result.nearBottom && result.shown && readable,
    "Place compact captions above the timeline " + JSON.stringify(result));
  assert.deepEqual(result.visible, ["Three", "Four"], "Keep the two latest rolling caption lines");
}
