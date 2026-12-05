export async function readTranscript(id) {
  const deadline = performance.now() + 12_000;
  const visible = (element) => element?.checkVisibility() &&
    !element.closest("[hidden], [aria-hidden=true], [visibility=ENGAGEMENT_PANEL_VISIBILITY_HIDDEN]");

  const readRows = () => {
    const rows = [];
    for (const segment of document.querySelectorAll(
      "transcript-segment-view-model, ytd-transcript-segment-renderer"
    )) {
      if (!visible(segment)) continue;
      const time = segment.querySelector("[class$='Timestamp'], .segment-timestamp")?.textContent.trim();
      const text = segment.querySelector("span[role=text], .segment-text")?.textContent.trim();
      if (!time || !text || !/^\d+(?::\d\d){1,2}$/.test(time)) continue;
      const seconds = time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
      rows.push({ seconds, text: text.replace(/\s+/g, " ") });
    }
    return rows;
  };

  let clicked = false;
  let expanded = false;
  let descriptionReadyAt;
  let previousLength = 0;
  let previousLast = -1;
  let rowsStableAt = performance.now();
  let rows = [];
  let wake;
  const observer = new MutationObserver(() => wake?.());
  const waitForChange = () => new Promise((resolve) => {
    const timer = setTimeout(() => wake?.(), 250);
    wake = () => {
      clearTimeout(timer);
      wake = undefined;
      resolve();
    };
  });

  const pause = (event) => {
    if (event.target instanceof HTMLVideoElement) event.target.pause();
  };
  // Only runs in the extension's muted background tab.
  document.addEventListener("play", pause, true);
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden", "visibility", "aria-hidden", "aria-selected"]
  });
  for (const video of document.querySelectorAll("video")) video.pause();

  try {
    while (performance.now() < deadline) {
      if (new URL(location.href).searchParams.get("v") !== id) return { status: "unavailable" };
      const meta = document.querySelector("ytd-watch-metadata");
      const title = meta?.querySelector("h1 yt-formatted-string, h1")?.textContent.trim() ||
        document.querySelector("meta[property='og:title']")?.content;
      if (visible(document.querySelector("ytd-player-error-message-renderer, yt-playability-error-supported-renderers"))) {
        return { status: "unavailable", title };
      }

      rows = readRows();
      if (rows.length) {
        const last = rows.at(-1).seconds;
        if (rows.length !== previousLength || last !== previousLast) rowsStableAt = performance.now();
        if (performance.now() - rowsStableAt >= 300) return { status: "ok", title, rows };
        previousLength = rows.length;
        previousLast = last;
      }

      if (meta && title && !clicked) {
        // The structured renderer works even if YouTube translates the button label.
        const buttons = [...meta.querySelectorAll(
          "ytd-video-description-transcript-section-renderer button, button[aria-label='Show transcript']"
        )];
        const transcriptButton = buttons.find(visible);
        const expandButton = meta.querySelector("#description-inline-expander #expand");
        if (transcriptButton) {
          transcriptButton.click();
          clicked = true;
        } else if (!expanded && visible(expandButton)) {
          expandButton.click();
          expanded = true;
        }
        descriptionReadyAt ??= performance.now();
        if (!clicked && !buttons.length && performance.now() - descriptionReadyAt > 3500) {
          return { status: "no-captions", title };
        }
      }

      if (clicked && !rows.length) {
        const transcriptTab = document.querySelector("button[role=tab][aria-label='Transcript']");
        if (visible(transcriptTab) && transcriptTab.getAttribute("aria-selected") === "false") {
          transcriptTab.click();
        }
      }
      await waitForChange();
    }

    const title = document.querySelector("ytd-watch-metadata h1")?.textContent.trim() ||
      document.querySelector("meta[property='og:title']")?.content;
    if (rows.length) return { status: "ok", title, rows };
    return { status: "transcript-error", title };
  } finally {
    document.removeEventListener("play", pause, true);
    observer.disconnect();
  }
}
