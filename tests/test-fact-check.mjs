import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { launch, page } from "./chrome-test.mjs";

// Exercise the real queue, panel and worker. Only captions, model and evidence
// responses are fixtures. No calls to source sites are allowed in this test.
function fixtures() {
  const send = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = async (msg) => {
    if (msg.type !== "get-transcript") return send(msg);
    return {
      title: "Testing the Moon landing", status: "ok",
      rows: [
        { text: "Apollo 11 landed on the Moon in 1969, but I think the rocket was ugly.", seconds: 21 },
        { text: "Humans will live on Mars next year.", seconds: 43 },
        { text: "The Eiffel Tower is in Paris.", seconds: 54 }
      ]
    };
  };
  Object.defineProperty(globalThis, "LanguageModel", { value: {
    availability: async () => {
      if (!localStorage.delayModel) return "available";
      return new Promise((resolve) => { globalThis.finishAvailability = () => resolve("downloadable"); });
    },
    create: async () => ({
      destroy() {},
      async prompt(input) {
        const { captions } = JSON.parse(input);
        if (globalThis.failModel && !captions) throw new Error("Test model unavailable.");
        // Deliberately try to classify everything as fact.
        return JSON.stringify(captions ? {
          statements: captions.map(([line]) => ({ line, kind: "fact", keywords: line === 1 ? "apollo 11 moon" : "eiffel tower" }))
        } : {
          kind: "fact", matches: [
            { sentence: 1, relation: "supports", url: "javascript:alert(1)" },
            { sentence: 2, relation: "supports" }, { sentence: 91, relation: "conflicts" }
          ]
        });
      }
    })
  } });
  globalThis.calls = [];
  globalThis.fetch = async (url, options) => {
    globalThis.calls.push([url.href, options.credentials, options.referrerPolicy, options.redirect]);
    if (globalThis.block) {
      return new Promise((_, reject) => options.signal.addEventListener("abort", () => {
        globalThis.aborts = (globalThis.aborts || 0) + 1;
        reject(options.signal.reason);
      }, { once: true }));
    }
    if (globalThis.offline) throw new Error("Test offline.");
    const statement = "In 1969, Apollo 11 landed on the Moon.";
    const wiki = { batchcomplete: true, query: { pages: [
      { title: "Apollo 11", extract: statement, lastrevid: 123 },
      { title: "Malicious", extract: statement, lastrevid: "../../bad" }
    ] } };
    const pmc = { resultList: { result: [
      { id: "42", source: "MED", title: "<img onerror=bad()>A study of Apollo 11", pubYear: "2020", doi: "10.1000/example",
        abstractText: "Apollo 11 landed on the Moon in the summer of 1969." },
      { id: "../invalid", source: "MED", title: "Invalid link", abstractText: statement }
    ] } };
    return Response.json(url.hostname === "en.wikipedia.org" ? wiki : pmc);
  };
}

const chrome = await launch();
try {
  const { id } = await chrome.send("Extensions.loadUnpacked", { path: resolve(process.argv[2] || "extension") });
  const panel = await page(chrome, "chrome-extension://" + id + "/panel.html");
  const run = panel.evaluate;
  const until = async (condition) => {
    for (let i = 0; i < 100; i++) {
      if (await run(condition).catch(() => false)) return;
      await wait(60);
    }
    assert.fail(condition + "\n" + await run("document.body.innerText"));
  };
  const click = (selector, i = 0) => run("document.querySelectorAll(" + JSON.stringify(selector) + ")[" + i + "].click(); true");
  const reload = async () => {
    await panel.command("Page.reload");
    await until('!!document.querySelector("#queue") && !!globalThis.calls');
  };
  await panel.command("Emulation.setDeviceMetricsOverride", { width: 330, height: 940, deviceScaleFactor: 1, mobile: false });
  await panel.command("Page.addScriptToEvaluateOnNewDocument", { source: "(" + fixtures.toString() + ")()" });
  await reload();
  await run(`(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    const id = "jNQXAC9IVRw";
    const result = { id, title: "Existing recap", summary: "Keep this recap.", jump: null, verdict: "unclear", reason: "Test" };
    await chrome.storage.local.remove("watched:" + id);
    await chrome.storage.session.set({ ["queue:" + windowId]: [{ windowId, id, requestId: "existing", result }] });
  })()`);
  await until('document.querySelector("#queue .fact-link")?.hidden === false');
  await click("#queue .fact-link");
  await until('document.querySelectorAll("#facts .claim").length === 4');
  assert.deepEqual(await run('[...document.querySelectorAll(".claim .badge")].map(el=>el.textContent)'),
    ["Checkable claim", "Opinion · unrated", "Prediction · unrated", "Checkable claim"]);
  assert.equal(await run('document.querySelector("#facts").hidden'), false);
  assert.equal(await run("calls.length"), 0);
  assert.equal(await run('document.querySelector(".claim-head a").href'), "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=21s");
  await click(".claim-options button", 1);
  assert.equal(await run('document.querySelector(".check-selected").textContent'), "Check selected (1)");
  await click(".check-selected");
  await until('document.querySelectorAll(".passage").length === 2 && !document.querySelector(".claim-options button").disabled');
  assert.equal(await run('document.querySelector(".claim .badge").textContent'), "Sources support claim");
  const requests = await run("calls");
  assert.equal(requests.length, 2);
  for (const [href, credentials, referrer, redirect] of requests) {
    const url = new URL(href);
    assert.ok(["https://en.wikipedia.org", "https://www.ebi.ac.uk"].includes(url.origin));
    assert.equal(url.searchParams.get("gsrsearch") || url.searchParams.get("query"), "apollo 11 moon");
    assert.ok(!href.includes("jNQXAC9IVRw"));
    assert.deepEqual([credentials, referrer, redirect], ["omit", "no-referrer", "error"]);
  }
  assert.deepEqual(await run('[...document.querySelectorAll(".passage > a")].map(el=>el.href)'),
    ["https://en.wikipedia.org/w/index.php?oldid=123", "https://europepmc.org/article/MED/42"]);
  assert.equal(await run('document.querySelector(\'.passage a[href^="https://doi.org/"]\').href'), "https://doi.org/10.1000/example");
  assert.equal(await run('document.querySelectorAll(".passage img").length'), 0);
  assert.equal(await run("document.documentElement.scrollWidth <= innerWidth"), true);
  await reload();
  await until('document.querySelectorAll(".passage").length === 2');
  assert.equal(await run("calls.length"), 0);
  assert.equal(await run('document.querySelectorAll(".claim .badge")[3].textContent'), "Opinion · unrated");
  console.log("Opt-in, exact searches, timestamp, two independent links, overrides, narrow layout and session restoration passed.");

  await run("globalThis.offline=true");
  await click(".fact-terms input");
  await click(".check-selected");
  await until('document.body.innerText.includes("Europe PMC unavailable")');
  assert.equal(await run('document.querySelector(".claim .badge").textContent'), "Not enough evidence");
  assert.equal(await run('document.querySelectorAll(".passage").length'), 0);
  await run("globalThis.offline=false;globalThis.failModel=true");
  await click(".fact-terms input");
  await click(".check-selected");
  await until('document.body.innerText.includes("Comparison unavailable")');
  assert.equal(await run('document.querySelectorAll(".passage").length'), 2);
  assert.equal(await run('document.querySelector(".claim .badge").textContent'), "Not enough evidence");
  await click(".claim-options button");
  assert.equal(await run('document.querySelectorAll(".passage").length'), 0);
  assert.equal(await run('document.querySelector(".claim .badge").textContent'), "Opinion · unrated");
  await click(".claim-options button");
  await run("globalThis.block=true");
  await click(".fact-terms input");
  await click(".check-selected");
  await until("calls.length === 6");
  await click(".check-selected");
  await until('globalThis.aborts === 2 && document.body.innerText.includes("Stopped")');
  await click(".check-selected");
  await until("calls.length === 8");
  await click("#facts .dismiss");
  await until('!document.querySelector("#facts .card") && globalThis.aborts === 4');
  assert.equal(await run('document.querySelector("#queue .summary").textContent'), "Keep this recap.");
  assert.deepEqual(await run('chrome.storage.local.get("watched:jNQXAC9IVRw")'), {});
  console.log("Offline, model failure, active cancellation and dismissal passed. No recap or Watched side effects.");

  await click("#show-recaps");
  await run('localStorage.delayModel="1"; true');
  await reload();
  await until('!!globalThis.finishAvailability && !!document.querySelector("#queue .summary") && !document.querySelector("#recaps").hidden');
  await run('localStorage.removeItem("delayModel"); globalThis.finishAvailability(); true');
  await until('!document.querySelector("#status-action").hidden');
  assert.equal(await run('document.querySelector("#status").hidden'), true);
  console.log("Late model setup left completed recaps in place.");
} finally {
  await chrome.close();
}
