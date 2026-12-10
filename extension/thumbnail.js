(async () => {
  const { videoId } = await import(chrome.runtime.getURL("video.js"));
  const thumbnails = [
    "a#thumbnail[href]",
    "a.yt-lockup-view-model__content-image[href]",
    "a.yt-lockup-view-model-wiz__content-image[href]",
    "a[href]:has(> yt-thumbnail-view-model)",
    "a.shortsLockupViewModelHostEndpoint[href]",
    "a.reel-item-endpoint[href]",
    "a.ytd-reel-item-renderer[href]"
  ].join(", ");
  const cards = "ytd-video-renderer, ytd-rich-grid-media, yt-lockup-view-model, " +
    "ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model, ytd-reel-item-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer";
  const hoverLink = "a.ytdVideoPreviewMediaContainerLink[href]";
  const timeline = ".ytPlayerProgressBarHost, .ytp-progress-bar-container";
  const nextAttribute = "data-quick-summary-next";
  let route = location.href;
  let preview;

  function closePreview() {
    const current = preview;
    if (!current) return;
    preview = undefined;
    clearInterval(current.timer);
    current.listeners?.abort();
    current.actions?.remove();
    current.anchor.removeAttribute(nextAttribute);
    current.player?.removeAttribute(nextAttribute);
    current.media?.pause();
    if (document.fullscreenElement === current.player) {
      document.exitFullscreen().catch(() => {});
    }
    document.dispatchEvent(new Event("quick-summary-release-thumbnail"));
  }

  function resetForNavigation() {
    if (route === location.href) return;
    route = location.href;
    closePreview();
  }

  function pinWhenReady(current) {
    for (const link of document.querySelectorAll(hoverLink)) {
      if (videoId(link.href) !== current.id) continue;
      const player = link.closest("ytd-video-preview");
      const media = player?.querySelector("video");
      if (!media || !player.checkVisibility()) continue;
      const area = player.closest("ytd-video-preview-loader") ?? player.parentElement;
      const listeners = new AbortController();
      const { signal } = listeners;
      const actions = document.createElement("div");
      actions.className = "quick-summary-preview-actions";
      const fullscreenButton = document.createElement("button");
      fullscreenButton.type = "button";
      fullscreenButton.className = "quick-summary-fullscreen";
      fullscreenButton.textContent = "Full screen";
      fullscreenButton.addEventListener("click", (event) => {
        event.stopPropagation();
        const transition = document.fullscreenElement === player
          ? document.exitFullscreen()
          : player.requestFullscreen();
        transition.catch(() => {
          if (preview === current) player.dataset.quickSummaryNext = "Full screen unavailable · click to stop";
        });
      }, { signal });
      player.addEventListener("fullscreenchange", () => {
        fullscreenButton.textContent = document.fullscreenElement === player ? "Exit full screen" : "Full screen";
      }, { signal });

      const openVideo = document.createElement("a");
      openVideo.className = "quick-summary-open-video";
      openVideo.href = current.anchor.href;
      openVideo.textContent = "Open video";
      openVideo.addEventListener("click", (event) => {
        event.stopPropagation();
        if (event.defaultPrevented || event.button !== 0 ||
            event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        closePreview();
        location.assign(openVideo.href);
      }, { signal });
      actions.append(fullscreenButton, openVideo);
      Object.assign(current, { player, media, area, listeners, actions });
      player.append(actions);

      const play = () => media.play().catch(() => {});
      const soundReadyAt = performance.now() + 250;
      const stopAutomaticSound = () => player.removeEventListener("timeupdate", enableSound, true);
      const enableSound = ({ target: video }) => {
        if (!(video instanceof HTMLVideoElement) || performance.now() < soundReadyAt || video.paused ||
            video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        if (current.short && (!video.muted || video.currentTime < 0.25 || video.currentTime > 2.5)) return;
        if (!current.short) stopAutomaticSound();
        video.dispatchEvent(new Event("quick-summary-enable-preview-sound", { bubbles: true }));
      };
      // Shorts can reapply the native mute setting or replace the media as playback starts.
      player.addEventListener("timeupdate", enableSound, { capture: true, signal });
      if (current.short) {
        player.addEventListener("click", (event) => {
          if (event.target instanceof Element && event.target.closest(".ytmMuteButtonButton, .ytp-mute-button")) {
            stopAutomaticSound();
          }
        }, { capture: true, signal });
        window.addEventListener("keydown", (event) => {
          if (event.key.toLowerCase() === "m" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            stopAutomaticSound();
          }
        }, { capture: true, signal });
      }
      if (media.paused) play();

      // Chrome may pause a muted video when its tab becomes hidden.
      let retriedInBackground = false;
      media.addEventListener("pause", () => {
        if (media.ended || retriedInBackground || (!document.hidden && document.hasFocus())) return;
        retriedInBackground = true;
        play();
      }, { signal });
      const resumeOnReturn = () => {
        if (document.hidden || !retriedInBackground) return;
        retriedInBackground = false;
        if (media.paused && !media.ended) play();
      };
      document.addEventListener("visibilitychange", resumeOnReturn, { signal });
      window.addEventListener("focus", resumeOnReturn, { signal });
      media.addEventListener("ended", closePreview, { signal });
      current.anchor.dataset.quickSummaryNext = "Click to stop";
      player.dataset.quickSummaryNext = "Preview playing · click to stop";
      clearInterval(current.timer);
      return true;
    }
    return false;
  }

  function openPreview(anchor, id) {
    closePreview();
    const card = anchor.closest("ytd-rich-item-renderer") ?? anchor.closest(cards) ?? anchor;
    const url = new URL(anchor.href);
    const short = url.origin === location.origin && url.pathname.startsWith("/shorts/");
    const current = { anchor, id, card, short };
    preview = current;
    const accepted = !anchor.dispatchEvent(new Event("quick-summary-play-thumbnail", {
      bubbles: true,
      cancelable: true
    }));
    if (!accepted) {
      if (short) {
        current.unavailable = true;
        anchor.dataset.quickSummaryNext = "Preview unavailable";
        return true;
      }
      closePreview();
      return false;
    }
    if (pinWhenReady(current)) return true;

    anchor.dataset.quickSummaryNext = "Starting preview…";
    const deadline = Date.now() + 4500;
    current.timer = setInterval(() => {
      if (pinWhenReady(current) || Date.now() < deadline) return;
      clearInterval(current.timer);
      current.unavailable = true;
      document.dispatchEvent(new Event("quick-summary-release-thumbnail"));
      anchor.dataset.quickSummaryNext = short ? "Preview unavailable" : "Preview unavailable · click to open";
    }, 100);
    return true;
  }

  function holdPreview(event) {
    const current = preview;
    const target = event.target;
    if (!current || current.unavailable || !(target instanceof Element)) return;
    // Let YouTube clear the timestamp and storyboard when the pointer leaves its timeline.
    if (target.closest(timeline)) return;
    // The player can close directly when the pointer leaves its overlay.
    if (current.card.contains(target) || current.area?.contains(target) ||
        target.closest("ytd-video-preview-loader")) event.stopImmediatePropagation();
  }

  function onThumbnailClick(event) {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 || event.detail === 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !chrome.runtime?.id) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const clicked = target.closest(thumbnails + ", " + hoverLink);
    const control = target.closest("button, [role=button], input, [role=slider]");
    if (!clicked || target.closest(timeline) || (control && clicked.contains(control))) return;
    const id = videoId(clicked.href);
    if (!id) return;

    resetForNavigation();

    const current = preview;
    // The inline player sits above the thumbnail and remains clickable in full screen.
    if (current?.id === id && (current.anchor === clicked || clicked.matches(hoverLink))) {
      if (!current.unavailable || current.short) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      closePreview();
      return;
    }

    if (clicked.matches(hoverLink) || !openPreview(clicked, id)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  window.addEventListener("click", onThumbnailClick, true);
  for (const type of ["pointerout", "mouseout", "pointerleave", "mouseleave"]) {
    window.addEventListener(type, holdPreview, true);
  }
  window.addEventListener("scroll", () => {
    if (preview && !preview.anchor.isConnected) closePreview();
  }, { passive: true, capture: true });
  window.addEventListener("popstate", resetForNavigation);
  document.addEventListener("yt-navigate-finish", resetForNavigation);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.fullscreenElement) closePreview();
  });
})().catch(console.warn);
