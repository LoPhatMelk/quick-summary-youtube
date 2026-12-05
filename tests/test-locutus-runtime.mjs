import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

const chrome = await launch();
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path: resolve("extension") });
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  await chrome.send("Target.activateTarget", { targetId: panel.targetId });
  await setTimeout(700);
  const api = await panel.evaluate(`(async () => {
    const { modelAvailability } = await import(chrome.runtime.getURL("model.js"));
    return {
      version: chrome.runtime.getManifest().version,
      chrome: navigator.userAgent.match(/Chrome\\/[\\d.]+/)?.[0],
      ai: await modelAvailability()
    };
  })()`);
  console.log("Locutus browser", api);
  const caption = await panel.evaluate(`(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    const request = { id: "jNQXAC9IVRw", windowId, requestId: crypto.randomUUID() };
    const evidence = await chrome.runtime.sendMessage({ type: "get-transcript", request });
    return { status: evidence?.status, rows: evidence?.rows?.length ?? 0, title: evidence?.title };
  })()`);
  console.log("Live YouTube captions", caption);

  if (api.ai === "unavailable") {
    const diagnostics = await page(chrome, "chrome://on-device-internals/");
    await setTimeout(1500);
    const status = await diagnostics.evaluate(`(() => {
      const read = (root) => [root.innerText ?? "", ...[...root.querySelectorAll("*")].filter(e => e.shadowRoot).map(e => read(e.shadowRoot))].join("\\n");
      return read(document.body).split("\\n").map(line => line.trim()).filter(Boolean).slice(0,75);
    })()`);
    console.log("Chrome on-device diagnostics", status);
    assert.fail("Chrome did not expose an available or downloadable on-device model.");
  }

  if (api.ai !== "available") {
    await panel.evaluate('document.getElementById("status-action").click(); true');
    let result;
    for (let attempt = 0; attempt < 150; attempt++) {
      await setTimeout(1800);
      result = await panel.evaluate(`(async () => {
        const { modelAvailability } = await import(chrome.runtime.getURL("model.js"));
        return { availability: await modelAvailability(), status: document.querySelector("#status-title").textContent,
          progress: document.querySelector("progress").value };
      })()`);
      if (attempt % 10 === 0) console.log("Model setup", result);
      if (result.availability === "available" || result.status.includes("Couldn’t")) break;
    }
    assert.equal(result?.availability, "available", "Model download did not complete.");
  }

  const result = await panel.evaluate(`(async () => {
    const { createModel, analyze } = await import(chrome.runtime.getURL("model.js"));
    const session = await createModel();
    try {
      return await analyze(session, "Me at the zoo", [
        { seconds: 1, text: "All right, so here we are, in front of the elephants." },
        { seconds: 4, text: "The cool thing about these guys is that they have really, really long trunks." }
      ], AbortSignal.timeout(45000));
    } finally { session.destroy(); }
  })()`);
  assert.ok(result.summary.length > 20);
  console.log("On-device inference", { verdict: result.verdict, recapCharacters: result.summary.length });
  assert.ok(caption.status === "ok" && caption.rows > 0, "The real caption workflow must pass before Windows cleanup.");
} finally { await chrome.close(); }
