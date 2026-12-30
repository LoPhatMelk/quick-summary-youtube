(async () => {
  let preview;
  // Capture the whole keystroke before YouTube or the focused thumbnail
  // can also activate the watch player underneath the preview.
  function handlePreviewKey(event) {
    const current = preview;
    if (!current || current.unavailable || !event.isTrusted || event.defaultPrevented || event.isComposing) return;
    const { key, target } = event;
    const controls = target.closest?.(".quick-summary-playback, .quick-summary-finish, .quick-summary-preview-actions");
    const expanded = current.player && document.fullscreenElement === current.player;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    const editable = target.isContentEditable || target.closest?.("input:not([type=range]), textarea, select");
    const enter = key === "Enter";
    const arrow = expanded && (key === "ArrowLeft" || key === "ArrowRight");
    if (plain && (enter || arrow) && !editable) {
      // Preserve native keyboard activation of focused buttons and links.
      // The original thumbnail and the underlying player can still have
      // focus after a mouse click, even though the preview is now active.
      const interactive = target.closest?.("a, button, [role=button], [role=link], [role=menuitem], [role=slider], input");
      const outside = !expanded && !current.anchor.contains(target) && !current.player?.contains(target) &&
        !target.closest?.("#movie_player, ytd-miniplayer");
      const native = enter ? (controls && target.closest?.("button, a")) || (outside && interactive)
        : target.matches?.(".quick-summary-volume");
      if (!native && !current.player?.querySelector(".ad-showing, .ad-interrupting")) {
        event.stopImmediatePropagation();
        event.preventDefault();
        if (event.type !== "keydown" || current.finish) return;
        if (arrow) current.skipBy(key === "ArrowLeft" ? -10 : 10);
        else if (!event.repeat) current.togglePlayback?.();
        return;
      }
    }
    if (controls &&
        ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown", " ", "Enter"].includes(event.key)) {
      event.stopImmediatePropagation();
      return;
    }
    if (event.type === "keydown" && current.toggleMute && key.toLowerCase() === "m" &&
        !event.ctrlKey && !event.altKey && !event.metaKey && !editable &&
        !current.player.querySelector(".ad-showing, .ad-interrupting")) {
      event.stopImmediatePropagation();
      event.preventDefault();
      if (!event.repeat) current.toggleMute();
    }
  }
  for (const type of ["keydown", "keypress", "keyup"]) {
    window.addEventListener(type, handlePreviewKey, true);
  }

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

  function thumbnailTitle(anchor) {
    const card = thumbnailCard(anchor);
    const heading = card?.querySelector("#video-title, h3 a, h4 a, h3, h4");
    const title = heading?.title || heading?.textContent?.trim() || anchor.title ||
      anchor.querySelector("img")?.alt || anchor.getAttribute("aria-label") ||
      (anchor.matches(thumbnails) ? "" : anchor.textContent);
    return title?.replace(/\s+/g, " ").trim() ?? "";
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
    contextVideo = { id, title: thumbnailTitle(anchor) };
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
    // A feed refresh can replace the playing card without a URL or scroll event.
    if (preview && !preview.anchor.isConnected) closePreview();
    if (watched.size) scheduleWatchedMarks();
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  refreshWatched().catch(console.warn);

  // A full-screen window can be much wider and taller than the feed. That
  // changes YouTube's column count and can clamp a deep scroll to a new end.
  function rememberFeed(anchor) {
    const url = location.href;
    const x = scrollX, y = scrollY;
    const width = innerWidth, height = innerHeight;
    const grid = anchor.closest("ytd-rich-grid-renderer");
    if (grid) {
      grid.style.setProperty("--qs-feed-width", getComputedStyle(grid).width);
      grid.setAttribute("data-quick-summary-hold", "");
    }
    const shelves = [];
    for (let el = anchor.parentElement; el && el !== document.scrollingElement; el = el.parentElement) {
      if (el.scrollLeft) shelves.push([el, el.scrollLeft]);
    }

    return function restoreFeed() {
      const controller = new AbortController();
      const { signal } = controller;
      const release = () => {
        grid?.removeAttribute("data-quick-summary-hold");
        grid?.style.removeProperty("--qs-feed-width");
      };
      const stop = () => {
        if (signal.aborted) return;
        controller.abort();
        release();
      };
      if (location.href !== url || preview) return stop();
      // Chrome can restore the window and side panel after fullscreenchange.
      // Retry only across that transition and never fight a new scroll or click.
      const restore = () => {
        if (signal.aborted) return;
        if (location.href !== url || preview || document.fullscreenElement) return stop();
        if (scrollX !== x || scrollY !== y) window.scrollTo({ left: x, top: y, behavior: "instant" });
        for (const [el, left] of shelves) {
          if (el.isConnected && el.scrollLeft !== left) el.scrollLeft = left;
        }
      };
      const afterLayout = () => {
        if (innerWidth === width && innerHeight === height) release();
        restore();
        requestAnimationFrame(() => {
          restore();
          if (innerWidth === width && innerHeight === height) stop();
        });
      };
      for (const type of ["pointerdown", "wheel", "touchstart", "keydown", "yt-navigate-start"]) {
        window.addEventListener(type, stop, { capture: true, passive: true, signal });
      }
      window.addEventListener("resize", afterLayout, { signal });
      const timeout = setTimeout(stop, 1000);
      signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
      afterLayout();
    };
  }

  function closePreview() {
    const current = preview;
    if (!current) return;
    preview = undefined;
    clearInterval(current.timer);
    current.listeners.abort();
    current.actions?.remove();
    current.anchor.removeAttribute(nextAttribute);
    current.player?.removeAttribute(nextAttribute);
    (current.player?.querySelector("video") ?? current.media ?? current.startingMedia)?.pause();
    const leaving = document.fullscreenElement === current.player
      ? document.exitFullscreen().catch(() => {}) : null;
    const source = current.player?.isConnected ? current.player : document;
    source.dispatchEvent(new CustomEvent("quick-summary-release-thumbnail", {
      bubbles: true, detail: !!current.finish
    }));
    if (current.restoreFeed) {
      if (leaving) leaving.then(current.restoreFeed);
      else current.restoreFeed();
    }
  }

  function resetForNavigation() {
    if (route === location.href) return;
    route = location.href;
    closePreview();
    scheduleWatchedMarks();
  }

  function addFullscreenPlayback(current, fullscreenButton) {
    const { player, listeners: { signal } } = current;
    const video = () => player.querySelector("video");
    const expanded = () => document.fullscreenElement === player;
    const isAd = () => player.querySelector(".ad-showing, .ad-interrupting");
    const updateLabel = () => {
      if (preview !== current) return;
      const label = !expanded() ? (current.paused ? "Paused · Enter to resume" : "Preview playing · click to stop") :
        current.paused ? "Paused · click to resume" : "Preview playing · click to pause";
      if (player.dataset.quickSummaryNext !== label) player.dataset.quickSummaryNext = label;
    };

    function exitPreview(event) {
      if (event.type === "click") event.stopPropagation();
      if (preview !== current || !event.isTrusted) return;
      closePreview();
      // Use the existing local badge. Never dismiss a YouTube card, modify
      // the recap queue, or send a watch-history request to mark this exit.
      if (!watched.has(current.id)) {
        chrome.storage.local.set({ [watchedVideoPrefix + current.id]: true }).catch(console.warn);
      }
    }
    fullscreenButton.addEventListener("click", (event) => {
      if (expanded()) return exitPreview(event);
      event.stopPropagation();
      if (current.restoreFeed) return;
      current.restoreFeed = rememberFeed(current.anchor);
      player.requestFullscreen().catch(() => {
        if (preview !== current) return;
        current.restoreFeed();
        current.restoreFeed = undefined;
        player.dataset.quickSummaryNext = "Full screen unavailable · click to stop";
      });
    }, { signal });
    let looping;
    player.addEventListener("fullscreenchange", event => {
      if (event.target !== player || !current.restoreFeed) return;
      if (!expanded()) return exitPreview(event);
      fullscreenButton.textContent = "Exit full screen";
      if (current.title) {
        const title = document.createElement("div");
        title.className = "quick-summary-preview-title";
        title.dir = "auto";
        title.textContent = current.title;
        player.append(title);
        signal.addEventListener("abort", () => title.remove(), { once: true });
      }
      updateLabel();
      // A looping video never sends ended. Restore the native setting on release.
      if (video()?.loop) {
        looping = video();
        looping.loop = false;
      }
    }, { signal });
    signal.addEventListener("abort", () => {
      current.finish?.remove();
      if (looping) looping.loop = true;
    }, { once: true });

    // Reactivating a retired preview can replace or interrupt the first
    // play() request. Wait for the active video's actual playing event.
    let replaying = false;
    player.addEventListener("playing", event => {
      if (event.target !== video() || isAd()) return;
      if (current.paused || (current.finish && !replaying)) {
        event.target.pause();
        return;
      }
      replaying = false;
      current.finish?.remove();
      current.finish = undefined;
      updateLabel();
    }, { capture: true, signal });
    const resume = media => {
      current.paused = false;
      media.play().catch(() => {
        // The native player may still be loading another media element.
        if (!current.finish && media === video() && media.paused) {
          current.paused = true;
          updateLabel();
        }
      });
    };
    current.togglePlayback = () => {
      const media = video();
      if (!media || current.finish) return;
      if (media.paused) {
        resume(media);
      } else {
        current.paused = true;
        media.pause();
        updateLabel();
      }
    };

    current.showFinish = () => {
      if (current.finish) return;
      current.stopAutomaticSound();
      video()?.pause();
      const finish = document.createElement("div");
      current.finish = finish;
      finish.className = "quick-summary-finish";
      finish.setAttribute("role", "group");
      finish.setAttribute("aria-label", "Preview finished");
      const card = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = "Preview finished";
      const replay = document.createElement("button");
      replay.type = "button";
      replay.className = "quick-summary-replay";
      replay.textContent = "Replay";
      const exit = document.createElement("button");
      exit.type = "button";
      exit.className = "quick-summary-exit";
      exit.textContent = "Exit";
      finish.addEventListener("click", event => event.stopPropagation());
      exit.addEventListener("click", exitPreview);
      replay.addEventListener("click", () => {
        if (preview !== current) return;
        // Seeking into the final second can retire the native player before
        // ended. Ask YouTube to reactivate this same thumbnail in that case.
        if (player.querySelector("#inline-preview-player.ended-mode")) current.requestPlayer();
        const media = video();
        if (!media) return;
        replaying = true;
        media.currentTime = 0;
        resume(media);
      });
      card.append(title, replay, exit);
      finish.append(card);
      player.append(finish);
      replay.focus({ preventScroll: true });
    };

    // YouTube retires the entire preview on the final pause, even before
    // ended. Keep that last frame only for the full-screen decision.
    const onFinish = event => {
      const media = event.target;
      if (!(media instanceof HTMLVideoElement) || (!media.ended && !media.paused) ||
          media !== video() || isAd()) return;
      if (!expanded()) {
        if (event.type === "ended") closePreview();
        return;
      }
      if (!media.ended && !(media.paused && media.duration - media.currentTime <= 1 &&
          media.closest("#inline-preview-player.ended-mode"))) return;
      event.stopImmediatePropagation();
      current.showFinish();
    };
    for (const name of ["timeupdate", "pause", "ended"]) {
      player.addEventListener(name, onFinish, { capture: true, signal });
    }
    updateLabel();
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
      const { signal } = current.listeners;
      const actions = document.createElement("div");
      actions.className = "quick-summary-preview-actions";
      const fullscreenButton = document.createElement("button");
      fullscreenButton.type = "button";
      fullscreenButton.className = "quick-summary-fullscreen";
      fullscreenButton.textContent = "Full screen";

      const openVideo = document.createElement("a");
      openVideo.className = "quick-summary-open-video";
      openVideo.href = current.anchor.href;
      openVideo.textContent = "Open video";
      openVideo.target = "_blank";
      openVideo.rel = "noopener";
      openVideo.title = "Open video in a new tab";
      openVideo.addEventListener("click", (event) => {
        event.stopPropagation();
        if (event.defaultPrevented || event.button !== 0 ||
            event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        // Let Chrome follow the link in a new tab. Stop the old audio first.
        closePreview();
      }, { signal });
      actions.append(fullscreenButton, openVideo);
      Object.assign(current, { player, media, area, actions });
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
      addFullscreenPlayback(current, fullscreenButton);
      addPreviewControls(current, formatTime);

      // Chrome may pause a muted video when its tab becomes hidden.
      let retriedInBackground = false;
      media.addEventListener("pause", () => {
        if (current.paused || current.finish || media.ended || retriedInBackground || (!document.hidden && document.hasFocus())) return;
        retriedInBackground = true;
        play();
      }, { signal });
      const resumeOnReturn = () => {
        if (document.hidden || !retriedInBackground) return;
        retriedInBackground = false;
        if (media.paused && !media.ended && !current.paused && !current.finish) play();
      };
      document.addEventListener("visibilitychange", resumeOnReturn, { signal });
      window.addEventListener("focus", resumeOnReturn, { signal });
      current.anchor.dataset.quickSummaryNext = "Click to stop";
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
    const listeners = new AbortController();
    const current = { anchor, id, card, short, title: thumbnailTitle(anchor), listeners };
    preview = current;
    // YouTube can navigate to the same URL. Release the player before it
    // replaces the feed, even when the first frame is still loading.
    // A tab switch only changes focus or visibility and should keep playing.
    for (const type of ["yt-navigate-start", "beforeunload", "pagehide"]) {
      window.addEventListener(type, closePreview, { capture: true, passive: true, signal: listeners.signal });
    }
    const requestPlayer = () => !anchor.dispatchEvent(new Event("quick-summary-play-thumbnail", {
      bubbles: true,
      cancelable: true
    }));
    current.requestPlayer = requestPlayer;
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
    if (preview?.player && document.fullscreenElement === preview.player) {
      if (!preview.player.contains(target) || target.closest("button, a.quick-summary-open-video, input, select, " +
          ".quick-summary-playback, .quick-summary-preview-actions, .quick-summary-finish, [role=slider]") ||
          preview.player.querySelector(".ad-showing, .ad-interrupting")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      preview.togglePlayback();
      return;
    }
    const clicked = target.closest(thumbnails + ", " + hoverLink);
    const control = target.closest("button, [role=button], input, [role=slider]");
    if (!clicked || target.closest(timeline) || (control && clicked.contains(control))) return;
    const id = videoId(clicked.href);
    if (!id) return;

    resetForNavigation();

    const current = preview;
    // In the feed a second click still stops the thumbnail.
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
  window.addEventListener("popstate", resetForNavigation);
  document.addEventListener("yt-navigate-finish", resetForNavigation);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.fullscreenElement) closePreview();
  });
})().catch(console.warn);
