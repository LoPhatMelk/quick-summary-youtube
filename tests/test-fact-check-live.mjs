import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

// Run with the Locutus test profile under its recap-profile lock. This test
// explicitly opts into a source lookup for one public science-video statement.
const chrome = await launch();
let extensionId;
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] ?? "extension") });
  extensionId = id;
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  await chrome.send("Target.activateTarget", { targetId: panel.targetId });
  const run = panel.evaluate;
  const waitFor = async (expression, seconds) => {
    for (let i = 0; i < seconds; i++) {
      if (await run(expression)) return;
      if (await run('document.querySelector("#facts [data-field=retry]")?.hidden === false')) break;
      await wait(1000);
    }
    assert.fail(await run("document.body.innerText"));
  };
  await run(`(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    const request = { id: "libKVRa01L8", windowId, requestId: crypto.randomUUID() };
    await chrome.runtime.sendMessage({ type: "start-facts", request });
  })()`);
  await waitFor('document.querySelectorAll("#facts .claim").length > 0', 165);
  const claims = await run(`[...document.querySelectorAll(".claim")].map(row => ({
    text: row.querySelector(".claim-text").textContent,
    link: row.querySelector(".claim-head a").href,
    checkable: !!row.querySelector("input"),
    terms: row.querySelector("label")?.textContent
  }))`);
  assert.ok(claims.length <= 5 && claims.every((claim) => claim.link.startsWith("https://www.youtube.com/watch?v=libKVRa01L8")));
  const chosen = claims.findIndex((claim) => claim.checkable && /eight planets/i.test(claim.text));
  assert.notEqual(chosen, -1, "The live fixture or the model's selection of five statements changed. Inspect before re-selecting.");
  console.log("Live YouTube captions and local claim selection passed.", claims.length, "statements.", claims[chosen].terms);
  await run(`document.querySelectorAll(".claim").forEach((row, i) => {
    const box = row.querySelector("input");
    if (box && box.checked !== (i === ${chosen})) box.click();
  });
  document.querySelector(".check-selected").click(); true`);
  await waitFor('document.querySelector(".fact-consent [role=status]").textContent.includes("1 of 1 checked")', 130);
  const checked = await run(`(async () => {
    const key = "queue:" + (await chrome.windows.getCurrent()).id;
    const result = (await chrome.storage.session.get(key))[key].find(item => item.facts).result;
    return result.claims.filter(claim => claim.result).map(claim => claim.result);
  })()`);
  assert.equal(checked.length, 1);
  assert.deepEqual(checked[0].warnings, []);
  const sources = checked[0].sources;
  const links = await run('[...document.querySelectorAll(".passage > a")].map(a => a.href)');
  assert.deepEqual(links, sources.map((source) => source.url));
  assert.ok(sources.some((source) => source.provider === "Wikipedia" && source.relation === "supports" &&
    /eight/i.test(source.quote) && /planets/i.test(source.quote)), "Expected a matching Solar System passage.");
  assert.equal(checked[0].verdict, "supported");
  assert.deepEqual(await run('chrome.storage.local.get("watched:libKVRa01L8")'), {});
  console.log("Evidence checked, linked and saved without marking watched.", sources.map(({ title, url }) => ({ title, url })));
} finally {
  try {
    if (extensionId && process.env.QUICK_SUMMARY_REMOVE_TEST_EXTENSION === "1") {
      await chrome.send("Extensions.uninstall", { id: extensionId });
    }
  } finally {
    await chrome.close();
  }
}
