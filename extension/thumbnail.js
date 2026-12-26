(async () => {
  let preview;
  // Register before YouTube's shortcut handlers can consume the mute key.
  window.addEventListener("keydown", (event) => {
    if (event.target.closest?.(".quick-summary-playback") &&
        ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown", " ", "Enter"].includes(event.key)) {
      event.stopImmediatePropagation();
      return;
    }
    if (preview && event.key.toLowerCase() === "m" &&
        !event.ctrlKey && !event.altKey && !event.metaKey) {
      preview.stopAutomaticSound?.();
    }
  }, true);

  const { videoId, watchedVideoPrefix, formatTime } = await import(chrome.runtime.getURL("video.js"));
  const thumbnails = [
    "a#thumbnail[href]",
    "a.yt-lockup-view-model__content-image[href]",
    "a.ytLockupViewModelContentImage[href]",
    "a.yt-lockup-view-model-wiz__content-image[href]",
    "a[href]:has(> yt-thumbnail-view-model)",
    "a.shortsLockupViewModelHostEndpoint[href]:not(.shortsLockupViewModelHostOutsideMetadataEndpoint)",
    "a.reel-item-endpoint[href]",
    "a.ytd-reel-item-renderer[href]"
  ].join(", ");
  const cards = "ytd-video-renderer, ytd-rich-grid-media, yt-lockup-view-model, " +
    "ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model, ytd-reel-item-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer";
  const hoverLink = "a.ytdVideoPreviewMediaContainerLink[href]";
  const timeline = ".ytPlayerProgressBarHost, .ytp-progress-bar-container";
  const nextAttribute = "data-quick-summary-next";
  const watchedAttribute = "data-quick-summary-watched";
  let route = location.href;
  let watched = new Set();
  let watchedRead = 0;
  let watchFrame = 0;

  function thumbnailCard(anchor) {
    return anchor.closest("ytd-rich-item-renderer") ?? anchor.closest(cards);
  }

  // Keep the title of the exact right-click target even if YouTube recycles
  // the card while Chrome's menu is open. Only a Save action stores the title.
  let contextVideo;
  let noticeTimer;
  let savedNotice;
  window.addEventListener("contextmenu", (event) => {
    if (!event.isTrusted) return;
    contextVideo = undefined;
    const link = event.target.closest?.("a[href]");
    const id = videoId(link?.href);
    if (!id) return;
    const anchor = preview?.id === id && preview.player?.contains(link) ? preview.anchor : link;
    const card = thumbnailCard(anchor);
    const heading = card?.querySelector("#video-title, h3 a, h3, h4");
    const title = heading?.title || heading?.textContent?.trim() || anchor.title ||
      anchor.querySelector("img")?.alt || anchor.getAttribute("aria-label") ||
      (anchor.matches(thumbnails) ? "" : anchor.textContent);
    contextVideo = { id, title: title?.replace(/\s+/g, " ").trim() ?? "" };
  }, true);

  function showSavedNotice(text) {
    clearTimeout(noticeTimer);
    savedNotice?.remove();
    const notice = document.createElement("div");
    savedNotice = notice;
    notice.className = "quick-summary-saved-notice";
    notice.setAttribute("role", "status");
    const view = document.createElement("button");
    view.type = "button";
    view.textContent = "View list";
    view.addEventListener("click", async (event) => {
      if (!event.isTrusted) return;
      event.stopPropagation();
      if (await chrome.runtime.sendMessage({ type: "open-saved" }).catch(() => false)) {
        notice.remove();
      } else {
        notice.textContent = "Right-click a video and choose Open saved list.";
      }
    });
    notice.append(text, view);
    (document.fullscreenElement ?? document.body).append(notice);
    noticeTimer = setTimeout(() => notice.remove(), 4000);
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "saved-video-title") {
      respond(contextVideo?.id === message.id ? contextVideo : null);
    } else if (message.type === "saved-video-notice") {
      showSavedNotice(message.notice);
      respond(true);
    }
  });

  function markWatchedThumbnails() {
    watchFrame = 0;
    const marked = new Set();
    if (watched.size) {
      for (const anchor of document.querySelectorAll(thumbnails)) {
        if (watched.has(videoId(anchor.href))) marked.add(anchor);
      }
    }

    for (const anchor of document.querySelectorAll("[" + watchedAttribute + "]")) {
      if (!marked.delete(anchor)) anchor.removeAttribute(watchedAttribute);
    }
    for (const anchor of marked) anchor.setAttribute(watchedAttribute, "");
  }

  function scheduleWatchedMarks() {
    if (!watchFrame) watchFrame = requestAnimationFrame(markWatchedThumbnails);
  }

  async function refreshWatched() {
    const read = ++watchedRead;
    const keys = await chrome.storage.local.getKeys();
    if (read !== watchedRead) return;
    watched = new Set(keys.filter((key) => key.startsWith(watchedVideoPrefix))
      .map((key) => key.slice(watchedVideoPrefix.length)));
    scheduleWatchedMarks();
  }

  chrome.storage.local.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((key) => key.startsWith(watchedVideoPrefix))) {
      refreshWatched().catch(console.warn);
    }
  });
  new MutationObserver(() => {
    if (watched.size) scheduleWatchedMarks();
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  refreshWatched().catch(console.warn);

  function closePreview() {
    const current = preview;
    if (!current) return;
    preview = undefined;
    clearInterval(current.timer);
    current.listeners?.abort();
    current.actions?.remove();
    current.anchor.removeAttribute(nextAttribute);
    current.player?.removeAttribute(nextAttribute);
    (current.media ?? current.startingMedia)?.pause();
    if (document.fullscreenElement === current.player) {
      document.exitFullscreen().catch(() => {});
    }
    document.dispatchEvent(new Event("quick-summary-release-thumbnail"));
  }

  function resetForNavigation() {
    if (route === location.href) return;
    route = location.href;
    closePreview();
    scheduleWatchedMarks();
  }

  function pinWhenReady(current) {
    for (const link of document.querySelectorAll(hoverLink)) {
      if (videoId(link.href) !== current.id) continue;
      const player = link.closest("ytd-video-preview");
      const media = player?.querySelector("video");
      if (!media || !player.checkVisibility({ checkVisibilityCSS: true })) continue;
      const play = () => media.play().catch(() => {});
      if (media.paused && current.startingMedia !== media) {
        current.startingMedia = media;
        play();
      }
      if (media.paused || media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) continue;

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
      const captionsButton = document.createElement("button");
      captionsButton.type = "button";
      captionsButton.className = "quick-summary-captions";
      captionsButton.setAttribute("aria-label", "Closed captions");
      captionsButton.textContent = "CC";
      captionsButton.title = "Closed captions unavailable for this preview";
      captionsButton.disabled = true;
      const syncCaptions = (toggle = false) => {
        if (document.fullscreenElement !== player) return;
        captionsButton.dispatchEvent(new CustomEvent("quick-summary-preview-captions", {
          bubbles: true, detail: toggle
        }));
      };
      captionsButton.addEventListener("click", (event) => {
        event.stopPropagation();
        syncCaptions(true);
      }, { signal });
      // YouTube can replace the player or load its caption tracks after entering full screen.
      player.addEventListener("timeupdate", () => syncCaptions(), { capture: true, signal });
      player.addEventListener("fullscreenchange", () => {
        const expanded = document.fullscreenElement === player;
        fullscreenButton.textContent = expanded ? "Exit full screen" : "Full screen";
        if (expanded) {
          actions.append(captionsButton);
          syncCaptions();
        } else {
          captionsButton.remove();
        }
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

      const soundReadyAt = performance.now() + 250;
      const soundDeadline = soundReadyAt + 2500;
      const stopAutomaticSound = () => {
        player.removeEventListener("timeupdate", enableSound, true);
        if (current.short) document.dispatchEvent(new Event("quick-summary-stop-preview-sound"));
      };
      const enableSound = ({ target: video }) => {
        const now = performance.now();
        if (now > soundDeadline) {
          stopAutomaticSound();
          return;
        }
        if (!(video instanceof HTMLVideoElement) || now < soundReadyAt || video.paused ||
            video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        if (!current.short) stopAutomaticSound();
        if (!current.short || video.muted) {
          video.dispatchEvent(new Event("quick-summary-enable-preview-sound", { bubbles: true }));
        }
      };
      // Shorts can reapply the native mute setting or replace the media as playback starts.
      player.addEventListener("timeupdate", enableSound, { capture: true, signal });
      current.stopAutomaticSound = stopAutomaticSound;
      player.addEventListener("click", (event) => {
        if (event.isTrusted && event.target instanceof Element &&
            event.target.closest(".ytmMuteButtonButton, .ytp-mute-button, .ytp-unmute")) {
          stopAutomaticSound();
        }
      }, { capture: true, signal });
      addPreviewControls(current, formatTime);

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
    const card = thumbnailCard(anchor) ?? anchor;
    const url = new URL(anchor.href);
    const short = url.origin === location.origin && url.pathname.startsWith("/shorts/");
    const current = { anchor, id, card, short };
    preview = current;
    const requestPlayer = () => !anchor.dispatchEvent(new Event("quick-summary-play-thumbnail", {
      bubbles: true,
      cancelable: true
    }));
    let accepted = requestPlayer();
    if (accepted && pinWhenReady(current)) return;

    anchor.dataset.quickSummaryNext = "Starting preview…";
    const commandDeadline = Date.now() + 1500;
    const playbackDeadline = Date.now() + 8000;
    current.timer = setInterval(() => {
      const now = Date.now();
      if (!accepted && now < commandDeadline) accepted = requestPlayer();
      if (accepted && pinWhenReady(current)) return;
      if (now < (accepted ? playbackDeadline : commandDeadline)) return;
      clearInterval(current.timer);
      current.unavailable = true;
      document.dispatchEvent(new Event("quick-summary-release-thumbnail"));
      anchor.dataset.quickSummaryNext = "Preview unavailable · click to dismiss";
    }, 100);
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
      event.preventDefault();
      event.stopImmediatePropagation();
      closePreview();
      return;
    }

    if (clicked.matches(hoverLink)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    openPreview(clicked, id);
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
