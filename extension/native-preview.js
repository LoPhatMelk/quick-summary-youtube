(() => {
  const openAction = "yt-open-video-preview-action";
  const terminateAction = "yt-terminate-video-preview-action";
  let pinnedRenderer;
  let requestedOpen;
  let restoringShortSound;
  let captionChoice = false;
  const captionKey = "yt-player-caption-persistence";
  let initialCaptionSetting;

  // YouTube can turn captions on site-wide when starting or replaying a
  // Short. Preserve the pre-preview value unless another tab changes it.
  window.addEventListener("storage", event => {
    if (event.key === captionKey || event.key === null) initialCaptionSetting = undefined;
  });
  function restoreCaptionSetting() {
    const previous = initialCaptionSetting;
    if (previous === undefined) return;
    try {
      if (localStorage.getItem(captionKey) === previous) return;
      if (previous === null) localStorage.removeItem(captionKey);
      else localStorage.setItem(captionKey, previous);
    } catch { /* Site storage is disabled. */ }
  }

  // Open the shared inline player only in response to an extension-handled click.
  // Ignore native hover requests and keep hover termination away from a pinned player.
  window.addEventListener("yt-action", (event) => {
    if (event === requestedOpen) return;
    const action = event.detail?.actionName;
    if (action === openAction || (pinnedRenderer && action === terminateAction)) {
      event.stopImmediatePropagation();
    }
  }, true);

  // The native hover loader also dismisses its player when the window loses focus.
  window.addEventListener("blur", (event) => {
    if (pinnedRenderer && event.target === window) event.stopImmediatePropagation();
  }, true);

  document.addEventListener("quick-summary-release-thumbnail", (event) => {
    const renderer = pinnedRenderer;
    pinnedRenderer = undefined;
    captionChoice = false;
    restoreCaptionSetting();
    initialCaptionSetting = undefined;
    restoringShortSound = undefined;
    if (!renderer?.isConnected) return;
    // After the end prompt, YouTube can otherwise reopen this thumbnail
    // at its final frame. Leave partial playback positions alone.
    if (event.detail === true && event.target.matches?.("ytd-video-preview")) {
      try { event.target.querySelector("#inline-preview-player")?.stopVideo?.(); }
      catch { /* Always release the thumbnail even if the player has gone away. */ }
    }
    renderer.dispatchEvent(new CustomEvent("yt-action", {
      bubbles: true,
      composed: true,
      detail: { actionName: terminateAction, optionalAction: true, returnValue: [] }
    }));
  });

  document.addEventListener("quick-summary-stop-preview-sound", () => {
    restoringShortSound = undefined;
  });

  // Some Shorts previews immediately re-mute the media on volumechange even
  // though the native player has already accepted unMute(). Suppress only the
  // automatic unmute notification from the clicked preview during startup.
  document.addEventListener("volumechange", (event) => {
    const media = restoringShortSound;
    if (!media || event.target !== media || media.muted ||
        !media.closest("ytd-video-preview[data-quick-summary-next]")) return;
    const player = media.closest("#inline-preview-player");
    if (typeof player?.isMuted === "function" && !player.isMuted()) {
      event.stopImmediatePropagation();
    }
  }, true);

  document.addEventListener("quick-summary-enable-preview-sound", (event) => {
    const media = event.target;
    if (!(media instanceof HTMLVideoElement)) return;
    const preview = media.closest("ytd-video-preview");
    if (!preview) return;

    // The Shorts player can keep its own mute state after the media element is unmuted.
    const player = media.closest("#inline-preview-player");
    const link = preview.querySelector("a.ytdVideoPreviewMediaContainerLink");
    if (media.muted && link?.pathname.startsWith("/shorts/")) restoringShortSound = media;
    const unmute = preview.querySelector("button.ytp-unmute");
    if (media.muted && unmute?.checkVisibility({ checkVisibilityCSS: true })) unmute.click();
    if (typeof player?.unMute === "function") player.unMute();
    if (media.muted) media.muted = false;
  });

  // YouTube maps seconds to an index, then the index to a cell in an image
  // sheet. The final sheet may have fewer rows or columns than the others.
  function storyboardCell(preview, seconds) {
    const player = preview.querySelector("#inline-preview-player");
    if (!player || player.matches(".ad-showing, .ad-interrupting")) return;
    const levels = player.getNumberOfStoryboardLevels?.();
    if (!Number.isInteger(levels) || levels < 1) return;
    const level = levels - 1;
    const index = player.getStoryboardFrameIndex?.(seconds, level);
    if (!Number.isInteger(index) || index < 0) return;
    const cell = player.getStoryboardFrame?.(index, level);
    if (!cell) return;
    const { width, height, columns, rows, column, row } = cell;
    if (![width, height, columns, rows, column, row].every(Number.isInteger) ||
        width < columns || height < rows || column < 0 || column >= columns ||
        row < 0 || row >= rows) return;
    const url = new URL(cell.url);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".ytimg.com") ||
        !url.pathname.startsWith("/sb/" + player.getVideoData()?.video_id + "/")) return;
    return cell;
  }

  // Load only the hovered sheet. A slow response can reveal only its own
  // image, never overwrite a newer hover or restart the active video.
  const sheets = new WeakMap();
  document.addEventListener("quick-summary-preview-frame", (event) => {
    const slot = event.target;
    if (!pinnedRenderer || !(slot instanceof HTMLSpanElement) ||
        !slot.matches(".quick-summary-seek-frame") || !Number.isFinite(event.detail)) return;
    const preview = slot.closest("ytd-video-preview[data-quick-summary-next]");
    if (!preview) return;
    let cell;
    try { cell = storyboardCell(preview, event.detail); }
    catch { /* No usable storyboard. Keep showing the time. */ }
    let sheet = sheets.get(slot);
    if (!cell || sheet?.url !== cell.url) {
      clearTimeout(sheet?.timer);
      if (!cell) {
        if (sheet) {
          slot.replaceChildren();
          sheets.delete(slot);
        }
        return;
      }
      const image = new Image();
      image.alt = "";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("load", () => image.classList.add("ready"), { once: true });
      slot.replaceChildren(image);
      const { columns, rows, width, height, url } = cell;
      const aspect = (width / columns) / (height / rows);
      slot.style.aspectRatio = String(aspect);
      slot.toggleAttribute("data-portrait", aspect < 1);
      image.style.width = columns * 100 + "%";
      image.style.height = rows * 100 + "%";
      // Skip intermediate sheets when the pointer sweeps across a long video.
      const timer = setTimeout(() => {
        if (image.isConnected && slot.closest(".quick-summary-rail")?.matches(":hover")) image.src = url;
        else sheets.delete(slot);
      }, 55);
      sheet = { image, timer, url };
      sheets.set(slot, sheet);
    }
    sheet.image.style.left = -cell.column * 100 + "%";
    sheet.image.style.top = -cell.row * 100 + "%";
  });

  document.addEventListener("quick-summary-preview-captions", (event) => {
    const button = event.target;
    if (!pinnedRenderer || !(button instanceof HTMLButtonElement) || !button.matches(".quick-summary-cc")) return;
    const preview = button.closest("ytd-video-preview[data-quick-summary-next]");
    if (!preview) return;

    const player = preview.querySelector("#inline-preview-player");
    // Some Shorts have an empty track list. Keep CC available once this preview
    // has shown captions, even if YouTube removes its controls when the pointer leaves.
    const available = typeof player?.isSubtitlesOn === "function" &&
      typeof player.loadModule === "function" && typeof player.unloadModule === "function" &&
      !player.classList.contains("ad-showing") &&
      (button.hasAttribute("aria-pressed") || player.isSubtitlesOn() ||
        player.getOption?.("captions", "tracklist")?.length > 0 ||
        !!preview.querySelector(".ytmClosedCaptioningButtonButton[aria-pressed]:not(:disabled)"));
    // Start each preview with CC off. Keep a manual choice through seeks,
    // replays and quality changes without changing the watch-page preference.
    if (available && button.getAttribute("aria-pressed") !== String(player.isSubtitlesOn())) {
      restoreCaptionSetting();
    }
    if (available && event.detail === true) {
      captionChoice = !player.isSubtitlesOn();
    }
    if (available && player.isSubtitlesOn() !== captionChoice) {
      if (captionChoice) player.loadModule("captions");
      else player.unloadModule("captions");
    }

    const enabled = available && player.isSubtitlesOn();
    const state = available ? String(enabled) : null;
    if (button.getAttribute("aria-pressed") === state) return;
    button.disabled = !available;
    if (available) button.setAttribute("aria-pressed", state);
    else button.removeAttribute("aria-pressed");
    button.title = !available ? "Closed captions unavailable for this preview" :
      enabled ? "Turn off closed captions" : "Turn on closed captions";
  });

  // Restrict choices to streams offered by this preview. Some player builds
  // provide resolution labels with a frame rate, others only provide IDs.
  const resolutions = {
    tiny: "144p", small: "240p", medium: "360p", large: "480p",
    hd720: "720p", hd1080: "1080p", hd1440: "1440p", hd2160: "2160p",
    hd2880: "2880p", hd4320: "4320p"
  };
  function qualityOptions(player) {
    const data = player.getAvailableQualityData?.();
    const levels = Array.isArray(data) && data.length ? data :
      (player.getAvailableQualityLevels?.() ?? []).map(quality => ({ quality }));
    const choices = new Map();
    for (const { quality, qualityLabel, isPlayable } of levels) {
      if (isPlayable === false || quality === "auto" || !quality) continue;
      const label = qualityLabel || resolutions[quality];
      if (label) choices.set(quality, label);
    }
    return choices;
  }

  function switchQuality(player, quality) {
    const video = player.querySelector("video");
    if (!video) return;
    const position = video.currentTime;
    const seekable = Number.isFinite(video.duration);
    // YouTube synchronously writes its site-wide setting even in a preview.
    // Keep the user's watch-page choice and change only this player's stream.
    const key = "yt-player-quality";
    let previous;
    try { previous = localStorage.getItem(key); } catch { /* Site storage is disabled. */ }
    try {
      player.setPlaybackQualityRange(quality, quality);
      // A new source can reset the media clock to zero.
      if (seekable && Math.abs(video.currentTime - position) > 0.4) player.seekTo?.(position, true);
    } finally {
      if (previous !== undefined && localStorage.getItem(key) !== previous) {
        if (previous === null) localStorage.removeItem(key);
        else localStorage.setItem(key, previous);
      }
    }
  }

  document.addEventListener("quick-summary-preview-quality", (event) => {
    const menu = event.target;
    const host = document.fullscreenElement;
    if (!pinnedRenderer || !host?.matches("ytd-video-preview[data-quick-summary-next]") ||
        !(menu instanceof HTMLSelectElement) || !menu.matches(".quick-summary-quality") ||
        !host.contains(menu)) return;
    const player = host.querySelector("#inline-preview-player");
    if (!player || player.matches(".ad-showing, .ad-interrupting")) return;
    try {
      const choices = qualityOptions(player);
      const editable = choices.size > 1 && typeof player.setPlaybackQualityRange === "function";
      const choice = menu.value;
      if (event.detail === true && editable && (choice === "auto" || choices.has(choice))) {
        switchQuality(player, choice);
      }
      const current = choices.get(player.getPlaybackQuality?.());
      const auto = current ? "Auto (" + current + ")" : "Auto";
      const options = [...choices];
      if (menu.length !== options.length + 1 || options.some(([id, label], index) =>
        menu.options[index + 1].value !== id || menu.options[index + 1].text !== label)) {
        menu.replaceChildren(new Option(auto, "auto"), ...options.map(([id, label]) => new Option(label, id)));
      } else if (menu.options[0].text !== auto) {
        menu.options[0].text = auto;
      }
      const preferred = player.getPreferredQuality?.() ?? menu.value;
      const selected = choices.has(preferred) ? preferred : "auto";
      if (menu.value !== selected) menu.value = selected;
      menu.disabled = !editable;
      menu.title = editable ? "Preview resolution" + (current ? " · Playing " + current : "") :
        "Only automatic quality is available for this preview";
    } catch {
      // A missing player API must never break playback or other controls.
      menu.disabled = true;
      menu.title = "Resolution unavailable for this preview";
    }
  });

  function findPageLockup(anchor, id) {
    const grid = anchor.closest("ytd-rich-grid-renderer");
    const page = document.querySelector("ytd-app")?.data?.response ?? window.ytInitialData;
    const pending = [page?.contents, grid?.data?.contents];
    while (pending.length) {
      const node = pending.pop();
      if (!node || typeof node !== "object") continue;
      if (node.lockupViewModel?.contentId === id) return node.lockupViewModel;
      for (const child of Object.values(node)) {
        if (child && typeof child === "object") pending.push(child);
      }
    }
  }

  // This script runs on the page so it can read the preview command YouTube gave the clicked card.
  // The extension's recap and storage APIs remain in its isolated world.
  document.addEventListener("quick-summary-play-thumbnail", (event) => {
    const anchor = event.target;
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const url = new URL(anchor.href);
    if (url.origin !== location.origin) return;
    const shortId = url.pathname.match(/^\/shorts\/([\w-]{11})\/?$/)?.[1];
    const id = shortId ?? (url.pathname === "/watch" ? url.searchParams.get("v") : null);
    if (!/^[\w-]{11}$/.test(id ?? "")) return;

    const shortRenderer = shortId && anchor.closest("ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model, ytd-reel-item-renderer");
    const legacy = anchor.closest("ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-rich-grid-media");
    const rich = anchor.closest("ytd-rich-item-renderer");
    const desktop = anchor.closest("yt-lockup-view-model");
    const data = (shortRenderer || legacy)?.data;
    const renderedLockup = [rich?.data?.content?.lockupViewModel, desktop?.data]
      .find((item) => item?.contentId === id);
    const lockup = renderedLockup ?? (desktop && findPageLockup(anchor, id));
    const controls = data?.inlinePlayerData ?? lockup?.itemPlayback?.inlinePlayerData;
    const mediaRenderer = shortRenderer || (data?.inlinePlaybackEndpoint ? legacy : rich ?? legacy ?? desktop);
    if (!mediaRenderer) return;

    const navigationEndpoint = data?.navigationEndpoint ??
      (shortId ? data?.onTap?.innertubeCommand : controls?.onSelect?.innertubeCommand ??
        lockup?.rendererContext?.commandContext?.onTap?.innertubeCommand);
    const inlinePlaybackEndpoint = data?.inlinePlaybackEndpoint ?? controls?.onVisible?.innertubeCommand ??
      (!shortId && navigationEndpoint);
    const navigationVideoId = (shortId ? navigationEndpoint?.reelWatchEndpoint : navigationEndpoint?.watchEndpoint)?.videoId;
    if (inlinePlaybackEndpoint?.watchEndpoint?.videoId !== id || navigationVideoId !== id) return;

    if (!pinnedRenderer) {
      try { initialCaptionSetting = localStorage.getItem(captionKey); }
      catch { initialCaptionSetting = undefined; }
    }
    pinnedRenderer = mediaRenderer;

    const thumbnail = shortRenderer
      ? anchor.querySelector(".shortsLockupViewModelHostThumbnailParentContainer") ?? anchor
      : anchor.closest("ytd-thumbnail") ?? anchor;
    const accessibilityText = data?.accessibilityText ?? lockup?.rendererContext?.accessibilityContext?.label ??
      anchor.getAttribute("aria-label") ?? mediaRenderer.querySelector("#video-title")?.getAttribute("aria-label") ?? "";
    requestedOpen = new CustomEvent("yt-action", {
      bubbles: true,
      composed: true,
      detail: {
        actionName: openAction,
        optionalAction: true,
        returnValue: [],
        args: [{
          mediaRenderer,
          thumbnail,
          videoPreviewData: {
            inlinePlaybackEndpoint,
            navigationEndpoint,
            thumbnailOverlays: data?.thumbnailOverlays ?? [],
            accessibilityText
          },
          showPlayerControls: true,
          isAutoplay: false,
          onPlaybackResult() {}
        }]
      }
    });
    try {
      mediaRenderer.dispatchEvent(requestedOpen);
      // YouTube appends one return value for each action handler it calls.
      if (requestedOpen.detail.returnValue.length) {
        event.preventDefault();
      } else {
        pinnedRenderer = undefined;
        initialCaptionSetting = undefined;
      }
    } finally {
      requestedOpen = undefined;
    }
  }, true);
})();
