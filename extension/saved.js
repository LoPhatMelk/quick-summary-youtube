import { videoId } from "./video.js";

export const savedPrefix = "later:";

// Use one key per video so saves from different tabs cannot overwrite each other.
// Keep only the visible title and enough information to rebuild a clean link.
export async function saveForLater(info, tab) {
  const id = videoId(info.linkUrl);
  if (!id || !Number.isInteger(tab?.id)) return;
  const send = (message) => chrome.tabs.sendMessage(tab.id, message, { frameId: info.frameId ?? 0 })
    .catch(() => undefined);
  const key = savedPrefix + id;
  let notice;
  try {
    const [metadata, stored] = await Promise.all([
      send({ type: "saved-video-title", id }),
      chrome.storage.local.get(key)
    ]);
    const title = metadata?.id === id && typeof metadata.title === "string"
      ? metadata.title.trim().slice(0, 300) : "";
    const previous = stored[key];
    if (!previous || (!previous.title && title)) {
      await chrome.storage.local.set({ [key]: {
        title,
        short: new URL(info.linkUrl).pathname.startsWith("/shorts/"),
        savedAt: previous?.savedAt ?? Date.now()
      } });
    }
    notice = previous ? "Already saved" : "Saved for later";
  } catch (error) {
    console.warn("Could not save this video.", error);
    notice = "Couldn’t save video";
  }
  await send({ type: "saved-video-notice", notice });
}
