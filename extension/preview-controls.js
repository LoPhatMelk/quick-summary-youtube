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
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Preview controls");
  const time = element("span", "time");
  const seek = range("seek", "Seek in preview");
  const tip = element("span", "time-tooltip");
  tip.setAttribute("aria-hidden", "true");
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

  const captions = element("button", "cc");
  captions.type = "button";
  captions.setAttribute("aria-label", "Closed captions");
  captions.textContent = "CC";
  captions.title = "Closed captions unavailable for this preview";
  captions.disabled = true;
  const picker = element("label", "resolution");
  const quality = element("select", "quality");
  quality.setAttribute("aria-label", "Preview resolution");
  quality.disabled = true;
  quality.add(new Option("Auto", "auto"));
  picker.append(quality);
  const signalPlayer = (control, name, change = false) => {
    control.dispatchEvent(new CustomEvent("quick-summary-preview-" + name, {
      bubbles: true, detail: change
    }));
  };
  captions.addEventListener("click", () => signalPlayer(captions, "captions", true), { signal });
  quality.addEventListener("change", (event) => {
    if (event.isTrusted) signalPlayer(quality, "quality", true);
  }, { signal });
  function syncFullscreen() {
    if (document.fullscreenElement !== player) return;
    signalPlayer(captions, "captions");
    signalPlayer(quality, "quality");
  }
  player.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === player) {
      tools.append(captions, picker);
      syncFullscreen();
    } else {
      captions.remove();
      picker.remove();
    }
    sync();
  }, { signal });
  // The player can load quality levels and caption tracks after entering full screen.
  player.addEventListener("timeupdate", syncFullscreen, { capture: true, signal });
  player.append(bar);
  signal.addEventListener("abort", () => bar.remove(), { once: true });
  for (const type of ["click", "dblclick", "pointerdown", "mousedown", "touchstart"]) {
    bar.addEventListener(type, (event) => event.stopPropagation(), { signal });
  }

  let scrubbing = false;
  let lastVolume = 1;
  let mutedByUser = false;
  const clock = (seconds) => formatTime(Math.floor(seconds));
  function renderTime(value, total) {
    const text = clock(value) + " / " + clock(total);
    if (time.textContent !== text) time.textContent = text;
    seek.setAttribute("aria-valuetext", text);
    paint(seek);
  }
  function sync() {
    const video = media();
    if (!video) return;
    if (!scrubbing) {
      const duration = video.duration;
      const finite = Number.isFinite(duration) && duration > 0;
      const liveRange = duration === Infinity && video.seekable.length > 0;
      seek.disabled = !finite && !liveRange;
      if (!seek.disabled) {
        const end = finite ? duration : video.seekable.end(video.seekable.length - 1);
        seek.min = String(finite ? 0 : video.seekable.start(video.seekable.length - 1));
        seek.max = String(end);
        seek.step = end < 60 ? "0.1" : "1";
        seek.value = String(video.currentTime);
        renderTime(video.currentTime, end);
      } else {
        time.textContent = duration === Infinity ? "Live" : "–:––";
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

  seek.addEventListener("pointermove", (event) => {
    if (seek.disabled) return;
    const r = seek.getBoundingClientRect();
    const diameter = parseFloat(getComputedStyle(seek).getPropertyValue("--qs-thumb")) || 12;
    const fraction = Math.max(0, Math.min(1, (event.clientX - r.left - diameter / 2) / Math.max(1, r.width - diameter)));
    tip.textContent = clock(Number(seek.min) + fraction * (Number(seek.max) - Number(seek.min)));
    tip.style.left = "clamp(46px, " + (100 * fraction) + "%, calc(100% - 46px))";
  }, { signal });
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
