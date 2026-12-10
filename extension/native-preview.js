(() => {
  const openAction = "yt-open-video-preview-action";
  const terminateAction = "yt-terminate-video-preview-action";
  let pinnedRenderer;
  let requestedOpen;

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
    if (!renderer?.isConnected) return;
    renderer.dispatchEvent(new CustomEvent("yt-action", {
      bubbles: true,
      composed: true,
      detail: { actionName: terminateAction, optionalAction: true }
    }));
  });

  document.addEventListener("quick-summary-enable-preview-sound", (event) => {
    const media = event.target;
    if (!(media instanceof HTMLVideoElement) || !media.closest("ytd-video-preview")) return;
    const player = media.closest("#inline-preview-player");
    if (typeof player?.unMute === "function") player.unMute();
    if (media.muted) media.muted = false;
  });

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
    const data = (shortRenderer || legacy)?.data;
    const lockup = rich?.data?.content?.lockupViewModel;
    const controls = data?.inlinePlayerData ?? lockup?.itemPlayback?.inlinePlayerData;
    const mediaRenderer = shortRenderer || (data?.inlinePlaybackEndpoint ? legacy : rich ?? legacy);
    if (!mediaRenderer) return;

    const inlinePlaybackEndpoint = data?.inlinePlaybackEndpoint ?? controls?.onVisible?.innertubeCommand;
    const navigationEndpoint = data?.navigationEndpoint ??
      (shortId ? data?.onTap?.innertubeCommand : controls?.onSelect?.innertubeCommand);
    const navigationVideoId = (shortId ? navigationEndpoint?.reelWatchEndpoint : navigationEndpoint?.watchEndpoint)?.videoId;
    if (inlinePlaybackEndpoint?.watchEndpoint?.videoId !== id || navigationVideoId !== id) return;

    event.preventDefault();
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
    } finally {
      requestedOpen = undefined;
    }
  }, true);
})();
