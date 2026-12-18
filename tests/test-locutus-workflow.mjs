import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

const chrome = await launch();
let extensionId;
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] ?? "extension") });
  extensionId = id;
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  await chrome.send("Target.activateTarget", { targetId: panel.targetId });
  const availability = await panel.evaluate(`(async () => {
    const { modelAvailability } = await import(chrome.runtime.getURL("model.js"));
    return modelAvailability();
  })()`);
  assert.equal(availability, "available", "Chrome must reopen with its downloaded on-device model.");
  console.log("A fresh Chrome process reopened with the installed model.");
  // The first public release used session-only recap storage.
  const expectWatched = await panel.evaluate('chrome.runtime.getManifest().version !== "1.1.14"');

  await panel.evaluate(`(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    const request = { id: "jNQXAC9IVRw", windowId, requestId: crypto.randomUUID() };
    await chrome.storage.local.remove("watched:" + request.id);
    await chrome.storage.session.set({ ["queue:" + windowId]: [request] });
  })()`);
  let previousStatus;
  let retries = 0;
  const deadline = Date.now() + 270_000;
  while (Date.now() < deadline) {
    await setTimeout(1500);
    const state = await panel.evaluate(`(async () => {
      const { id } = await chrome.windows.getCurrent();
      const key = "queue:" + id;
      const { [key]: queue } = await chrome.storage.session.get(key);
      const result = queue?.[0]?.result;
      const card = document.querySelector("#queue .card");
      return {
        status: card?.querySelector('[data-field="status-text"]')?.textContent,
        retry: card?.querySelector('[data-field="retry"]')?.hidden === false,
        result: result && { title: result.title, verdict: result.verdict, characters: result.summary.length },
        source: card?.querySelector('[data-field="source"]')?.textContent,
        watched: (await chrome.storage.local.get("watched:jNQXAC9IVRw"))["watched:jNQXAC9IVRw"]
      };
    })()`);
    if (state.status !== previousStatus) {
      console.log("Panel", state.status || (state.result ? "done" : "loading"));
      previousStatus = state.status;
    }
    if (state.result) {
      assert.match(state.result.title, /me at the zoo/i);
      assert.ok(state.result.characters > 20 && state.source.includes("captions"));
      if (expectWatched) {
        assert.equal(state.watched, true, "Publishing the recap must persist the watched mark. Panel status: " + state.source);
        assert.match(state.source, /Marked watched on Home/);
      }
      console.log("End-to-end live YouTube recap saved", state.result);
      break;
    }
    if (state.retry) {
      assert.ok(retries < 3, "The side panel still needs a retry after three attempts.");
      retries++;
      await setTimeout(2400);
      await panel.evaluate("document.querySelector('[data-field=retry]').click(); true");
    }
  }
  const remaining = await panel.evaluate(`(async () => {
    const { id } = await chrome.windows.getCurrent();
    return (await chrome.storage.session.get("queue:" + id))["queue:" + id]?.[0]?.result?.summary?.length ?? 0;
  })()`);
  assert.ok(remaining > 20, "No live recap was saved.");
} finally {
  try {
    if (extensionId && process.env.QUICK_SUMMARY_REMOVE_TEST_EXTENSION === "1") {
      await chrome.send("Extensions.uninstall", { id: extensionId });
    }
  } finally {
    await chrome.close();
  }
}
