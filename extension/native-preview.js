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
