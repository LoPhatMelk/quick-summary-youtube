(() => {
  const openAction = "yt-open-video-preview-action";
  const terminateAction = "yt-terminate-video-preview-action";
  let pinnedRenderer;
  let requestedOpen;
  let restoringShortSound;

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

  document.addEventListener("quick-summary-release-thumbnail", () => {
    const renderer = pinnedRenderer;
    pinnedRenderer = undefined;
    restoringShortSound = undefined;
    if (!renderer?.isConnected) return;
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

  document.addEventListener("quick-summary-preview-captions", (event) => {
    const button = event.target;
    const preview = document.fullscreenElement;
    if (!pinnedRenderer || !preview?.matches("ytd-video-preview[data-quick-summary-next]") ||
        !(button instanceof HTMLButtonElement) || !button.matches(".quick-summary-captions") ||
        !preview.contains(button)) return;

    const player = preview.querySelector("#inline-preview-player");
    // Some Shorts have an empty track list. Keep CC available once this preview
    // has shown captions, even if YouTube removes its controls when the pointer leaves.
    const available = typeof player?.isSubtitlesOn === "function" &&
      typeof player.loadModule === "function" && typeof player.unloadModule === "function" &&
      !player.classList.contains("ad-showing") &&
      (button.hasAttribute("aria-pressed") || player.isSubtitlesOn() ||
        player.getOption?.("captions", "tracklist")?.length > 0 ||
        !!preview.querySelector(".ytmClosedCaptioningButtonButton[aria-pressed]:not(:disabled)"));
    if (available && event.detail === true) {
      // Toggling YouTube's own CC button also changes the saved watch-page preference.
      if (player.isSubtitlesOn()) player.unloadModule("captions");
      else player.loadModule("captions");
    }

    const enabled = available && player.isSubtitlesOn();
    const state = available ? String(enabled) : null;
    if (button.getAttribute("aria-pressed") === state) return;
    button.disabled = !available;
    if (available) button.setAttribute("aria-pressed", state);
    else button.removeAttribute("aria-pressed");
    button.textContent = !available ? "CC" : enabled ? "CC on" : "CC off";
    button.title = !available ? "Closed captions unavailable for this preview" :
      enabled ? "Turn off closed captions" : "Turn on closed captions";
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
      }
    } finally {
      requestedOpen = undefined;
    }
  }, true);
})();
