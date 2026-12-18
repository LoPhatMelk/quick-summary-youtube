export const watchedVideoPrefix = "watched:";

export function videoId(value) {
  try {
    const url = new URL(value, "https://www.youtube.com");
    if (url.protocol !== "https:") return null;
    let id;
    if (url.hostname === "youtu.be") {
      id = url.pathname.slice(1);
    } else if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) {
      id = url.pathname === "/watch"
        ? url.searchParams.get("v")
        : url.pathname.match(/^\/(?:shorts|live)\/([^/]+)\/?$/)?.[1];
    }
    return /^[\w-]{11}$/.test(id ?? "") ? id : null;
  } catch {
    return null;
  }
}

export function watchUrl(id, seconds) {
  const url = new URL("https://www.youtube.com/watch");
  url.searchParams.set("v", id);
  if (Number.isInteger(seconds) && seconds > 0) url.searchParams.set("t", seconds + "s");
  return url.href;
}

export function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const tail = String(seconds % 60).padStart(2, "0");
  if (minutes < 60) return minutes + ":" + tail;
  return Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0") + ":" + tail;
}
