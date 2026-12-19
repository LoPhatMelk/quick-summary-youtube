import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

const video = process.argv[2];
assert.match(video ?? "", /^[\w-]{11}$/);
const chrome = await launch();
try {
  const feed = await page(chrome, "https://www.youtube.com/watch?v=" + video);
  let status;
  for (let attempt = 0; attempt < 35; attempt++) {
    status = await feed.evaluate("JSON.stringify(window.ytInitialPlayerResponse?.playabilityStatus ?? {})")
      .then(JSON.parse).catch(() => ({}));
    if (status?.status) break;
    await pause(250);
  }
  console.log(JSON.stringify({ video, status: status?.status, reason: status?.reason }));
} finally {
  await chrome.close();
}
