// Loaded in the same isolated world as thumbnail.js. YouTube may swap the
// video element during startup, so read it from the pinned preview on demand.
function addPreviewControls(current, formatTime) {
  const { player, listeners: { signal } } = current;
  const media = () => player.querySelector("video");
  const element = (tag, name) => {
    const node = document.createElement(tag);
    node.className = "quick-summary-" + name;
    return node;
  };
  const range = (name, label) => {
    const input = element("input", name);
    input.type = "range";
    input.min = "0";
    input.max = "100";
    input.step = "1";
    input.setAttribute("aria-label", label);
    return input;
  };
  const paint = (input) => {
    const span = Number(input.max) - Number(input.min);
    const percentage = span > 0 ? 100 * (input.valueAsNumber - Number(input.min)) / span : 0;
    input.style.setProperty("--qs-level", percentage + "%");
  };
  const bar = element("div", "playback");
  bar.tabIndex = -1;
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Preview controls");
  const time = element("span", "time");
  const seek = range("seek", "Seek in preview");
  const tip = element("span", "time-tooltip");
  tip.setAttribute("aria-hidden", "true");
  const frame = element("span", "seek-frame");
  const stamp = element("span", "seek-time");
  tip.append(frame, stamp);
  const mute = element("button", "mute");
  mute.type = "button";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const speaker = document.createElementNS(svg.namespaceURI, "path");
  const waves = document.createElementNS(svg.namespaceURI, "path");
  speaker.setAttribute("d", "M3 9h4l5-4v14l-5-4H3Z");
  speaker.setAttribute("fill", "currentColor");
  svg.append(speaker, waves);
  mute.append(svg);
  const volume = range("volume", "Preview volume");
  const tools = element("div", "tools");
  const rail = element("div", "rail");
  tools.append(mute, volume);
  rail.append(seek, tip);
  bar.append(time, tools, rail);

  const skips = element("div", "skips");
  function skipButton(seconds, label, key) {
    const button = element("button", seconds < 0 ? "back" : "forward");
    button.type = "button";
    button.title = label + (seconds < 0 ? " (←)" : " (→)");
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-keyshortcuts", key);
    const icon = document.createElementNS(svg.namespaceURI, "svg");
    icon.setAttribute("viewBox", "0 0 36 36");
    icon.setAttribute("aria-hidden", "true");
    const arrow = document.createElementNS(svg.namespaceURI, "path");
    arrow.setAttribute("d", "M13 7h5a13 13 0 1 1-11.6 7.1M18 2l-5 5 5 5");
    if (seconds > 0) arrow.setAttribute("transform", "translate(36 0) scale(-1 1)");
    const number = document.createElementNS(svg.namespaceURI, "text");
    number.setAttribute("x", "18");
    number.setAttribute("y", "25");
    number.setAttribute("text-anchor", "middle");
    number.textContent = String(Math.abs(seconds));
    icon.append(arrow, number);
    button.append(icon);
    button.addEventListener("click", () => current.skipBy(seconds), { signal });
    return button;
  }
  const back = skipButton(-10, "Back 10 seconds", "ArrowLeft");
  const forward = skipButton(10, "Forward 10 seconds", "ArrowRight");
  skips.append(back, forward);

  const captions = element("button", "cc");
  // Use one control in both views, out of the way of YouTube's Watch later overlay.
  tools.append(captions);
  captions.type = "button";
  captions.setAttribute("aria-label", "Closed captions");
  captions.textContent = "CC";
  captions.title = "Closed captions unavailable for this preview";
  captions.disabled = true;
  const font = element("label", "font");
  font.textContent = "Aa";
  const size = element("select", "caption-size");
  size.setAttribute("aria-label", "Caption size");
  const levels = [75, 100, 125, 150, 175, 200];
  for (const level of levels) size.add(new Option(level + "%", String(level)));
  font.append(size);
  tools.append(font);

  // Keep text size independent of CC being on or off for this video.
  const defaults = { captionSizeTile: 150, captionSizeFullscreen: 100 };
  const sizes = {};
  const sizeKey = () => document.fullscreenElement === player ? "captionSizeFullscreen" : "captionSizeTile";
  function showSize() {
    const key = sizeKey();
    const percent = sizes[key] ?? defaults[key];
    size.value = String(percent);
    size.title = "Caption size · " + percent + "%";
    player.style.setProperty("--qs-cc-scale", String(percent / 100));
  }
  showSize();
  chrome.storage.local.get(defaults).then(saved => {
    if (signal.aborted) return;
    for (const key of Object.keys(defaults)) {
      if (levels.includes(saved[key])) sizes[key] ??= saved[key];
    }
    showSize();
  }).catch(console.warn);
  size.addEventListener("change", event => {
    const percent = Number(size.value);
    if (!event.isTrusted || !levels.includes(percent)) return;
    const key = sizeKey();
    sizes[key] = percent;
    showSize();
    chrome.storage.local.set({ [key]: percent }).catch(console.warn);
  }, { signal });
  signal.addEventListener("abort", () => player.style.removeProperty("--qs-cc-scale"), { once: true });

  const picker = element("label", "resolution");
  const quality = element("select", "quality");
  quality.setAttribute("aria-label", "Preview resolution");
  quality.disabled = true;
  quality.add(new Option("Auto", "auto"));
  picker.append(quality);
  const signalPlayer = (control, name, detail = false) => {
    control.dispatchEvent(new CustomEvent("quick-summary-preview-" + name, {
      bubbles: true, detail
    }));
  };
  captions.addEventListener("click", () => signalPlayer(captions, "captions", true), { signal });
  quality.addEventListener("change", (event) => {
    if (event.isTrusted) signalPlayer(quality, "quality", true);
  }, { signal });
  function syncOptions() {
    signalPlayer(captions, "captions");
    if (size.disabled !== captions.disabled) size.disabled = captions.disabled;
    if (document.fullscreenElement === player) signalPlayer(quality, "quality");
  }
  player.addEventListener("fullscreenchange", () => {
    const expanded = document.fullscreenElement === player;
    showSize();
    if (expanded) {
      tools.append(picker);
      bar.append(skips);
      // Enter should control playback after expanding, not activate Exit.
      bar.focus({ preventScroll: true });
      syncOptions();
    } else {
      skips.remove();
      picker.remove();
    }
    sync();
  }, { signal });
  // Caption tracks may arrive after the first frame, even in a thumbnail.
  for (const type of ["playing", "seeked", "timeupdate"]) {
    player.addEventListener(type, syncOptions, { capture: true, signal });
  }
  player.append(bar);
  syncOptions();
  signal.addEventListener("abort", () => bar.remove(), { once: true });
  for (const type of ["click", "dblclick", "pointerdown", "mousedown", "touchstart"]) {
    bar.addEventListener(type, (event) => event.stopPropagation(), { signal });
  }

  let scrubbing = false;
  let lastVolume = 1;
  let mutedByUser = false;
  const clock = (seconds) => formatTime(Math.floor(seconds));
  function renderTime(value, total) {
    // Narrow tiles can wrap the duration onto a second line.
    const text = clock(value) + " /\u00a0" + clock(total);
    if (time.textContent !== text) time.textContent = text;
    seek.setAttribute("aria-valuetext", text);
    paint(seek);
  }
  function seekBounds(video) {
    if (Number.isFinite(video.duration) && video.duration > 0) return [0, video.duration];
    if (video.duration !== Infinity) return;
    const ranges = video.seekable;
    const last = ranges.length - 1;
    if (last >= 0) return [ranges.start(last), ranges.end(last)];
  }
  current.skipBy = seconds => {
    const video = media();
    if (!video || current.finish || scrubbing || document.fullscreenElement !== player ||
        player.querySelector(".ad-showing, .ad-interrupting")) return;
    const bounds = seekBounds(video);
    if (!bounds) return;
    const [start, end] = bounds;
    const position = Math.max(start, Math.min(end, video.currentTime + seconds));
    video.currentTime = position;
    // A Short can retire the native player without firing ended when a
    // jump reaches the last frame. A live stream's current edge is not an end.
    if (position === video.duration) current.showFinish();
    sync();
  };
  function sync() {
    const video = media();
    if (!video) return;
    if (!scrubbing) {
      const bounds = seekBounds(video);
      seek.disabled = back.disabled = forward.disabled = !bounds;
      if (bounds) {
        const [start, end] = bounds;
        seek.min = String(start);
        seek.max = String(end);
        seek.step = end < 60 ? "0.1" : "1";
        seek.value = String(video.currentTime);
        renderTime(video.currentTime, end);
      } else {
        time.textContent = video.duration === Infinity ? "Live" : "–:––";
        seek.value = "0";
        paint(seek);
      }
    }
    // A late Shorts startup event or a new quality stream can reset the media.
    if (mutedByUser && !video.muted) video.muted = true;
    if (!mutedByUser && video.volume > 0) lastVolume = video.volume;
    const level = video.muted ? 0 : Math.round(video.volume * 100);
    volume.value = String(level);
    volume.title = level + "%";
    volume.setAttribute("aria-valuetext", volume.title);
    paint(volume);
    const label = level ? "Mute preview" : "Unmute preview";
    if (mute.title !== label) {
      mute.title = label;
      mute.setAttribute("aria-label", label);
      waves.setAttribute("d", level ? "M15 9q3 3 0 6M18 6q6 6 0 12" : "M16 9l6 6M22 9l-6 6");
    }
  }

  function showTime(event) {
    if (seek.disabled) return;
    const r = seek.getBoundingClientRect();
    const diameter = parseFloat(getComputedStyle(seek).getPropertyValue("--qs-thumb")) || 12;
    const fraction = Math.max(0, Math.min(1, (event.clientX - r.left - diameter / 2) / Math.max(1, r.width - diameter)));
    const seconds = Number(seek.min) + fraction * (Number(seek.max) - Number(seek.min));
    stamp.textContent = clock(seconds);
    tip.style.setProperty("--qs-at", 100 * fraction + "%");
    signalPlayer(frame, "frame", seconds);
  }
  seek.addEventListener("pointerenter", showTime, { signal });
  seek.addEventListener("pointermove", showTime, { signal });
  seek.addEventListener("input", () => {
    scrubbing = true;
    renderTime(seek.valueAsNumber, Number(seek.max));
  }, { signal });
  // Dragging back to the starting point can finish without a change event.
  seek.addEventListener("pointerup", () => { scrubbing = false; }, { signal });
  seek.addEventListener("change", () => {
    scrubbing = false;
    const video = media();
    if (video && !seek.disabled && !player.querySelector(".ad-showing, .ad-interrupting")) {
      video.currentTime = seek.valueAsNumber;
    }
    sync();
  }, { signal });
  for (const type of ["pointercancel", "blur"]) {
    seek.addEventListener(type, () => { scrubbing = false; sync(); }, { signal });
  }

  function adjustVolume(level) {
    const video = media();
    if (!video) return;
    current.stopAutomaticSound();
    mutedByUser = level === 0;
    if (level > 0) {
      if (video.muted) video.dispatchEvent(new Event("quick-summary-enable-preview-sound", { bubbles: true }));
      video.volume = level;
    } else {
      video.muted = true;
    }
    sync();
  }
  volume.addEventListener("input", () => adjustVolume(volume.valueAsNumber / 100), { signal });
  current.toggleMute = () => adjustVolume(volume.valueAsNumber ? 0 : lastVolume);
  mute.addEventListener("click", current.toggleMute, { signal });
  for (const type of ["timeupdate", "durationchange", "loadedmetadata", "volumechange", "seeked", "playing"]) {
    player.addEventListener(type, sync, { capture: true, signal });
  }
  sync();
}
