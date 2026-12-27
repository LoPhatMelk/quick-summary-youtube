import { classify } from "./claims.js";
import { checkClaim } from "./sources.js";
import { formatTime, watchUrl } from "./video.js";

const labels = {
  fact: "Checkable claim", opinion: "Opinion · unrated", prediction: "Prediction · unrated",
  unclear: "Unclear · unrated", supported: "Sources support claim", differs: "Evidence differs",
  mixed: "Sources disagree", insufficient: "Not enough evidence"
};
const relations = { supports: "Supports", conflicts: "Differs", context: "Related reading" };

function node(tag, style, text) {
  const el = document.createElement(tag);
  if (style) el.className = style;
  if (text) el.textContent = text;
  return el;
}

function link(href, title) {
  const el = node("a", "", title);
  el.href = href;
  el.target = "_blank";
  el.rel = "noopener noreferrer";
  return el;
}

function button(text, fn) {
  const el = node("button", "fact-link", text);
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}

function displaySources(area, result) {
  area.replaceChildren();
  if (!result) return;
  const { sources, warnings = [], checked } = result;
  if (warnings.length) area.append(node("p", "caution", warnings.join(" ")));
  if (!sources.length) {
    area.append(node("p", "fact-note", "No matching passage found. This leaves the claim unverified."));
    return;
  }
  const details = node("details", "evidence");
  details.open = sources.some((source) => source.relation !== "context");
  const when = new Date(checked).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const heading = details.open ? (sources.length === 1 ? " source" : " sources") : " related " + (sources.length === 1 ? "source" : "sources");
  details.append(node("summary", "", sources.length + heading + " · " + when));
  for (const source of sources) {
    const article = node("div", "passage");
    article.append(node("p", "fact-note", relations[source.relation] + " · " + source.provider),
      link(source.url, source.title));
    if (source.journal || source.paper) {
      const journal = node("p", "fact-note", source.journal);
      if (source.paper) journal.append(source.journal ? " · " : "", link(source.paper, "Original paper"));
      article.append(journal);
    }
    article.append(node("blockquote", "", source.quote));
    if (source.provider === "Wikipedia") {
      const credit = node("p", "fact-note", "Wikipedia contributors · ");
      credit.append(link("https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0"));
      article.append(credit);
    }
    details.append(article);
  }
  area.append(details);
}

export function showFacts(root, result, signal, save) {
  const { claims, id, sampled } = result;
  const list = node("div", "claim-list");
  const controls = node("div", "fact-consent");
  const note = node("p", "fact-note",
    (sampled ? "Sampled captions" : "From captions") + " · Up to 5 statements. AI can miss context. Check the passages.");
  root.replaceChildren(note);
  if (!claims.length) {
    root.append(node("p", "fact-note", "No clear statements found in these captions. No rating given."));
    return;
  }

  let scan;
  const status = node("p", "fact-note");
  status.setAttribute("role", "status");
  const error = node("p", "caution");
  error.setAttribute("role", "alert");
  const run = button("", () => scan ? scan.abort() : search());
  run.className = "check-selected";
  controls.append(node("p", "", "Review the search terms below. Check selected sends only checked terms to Wikipedia and Europe PMC."), run, status, error);
  root.append(controls, list);
  const rows = [];

  async function persist() {
    if (signal.aborted) return;
    try {
      if (!await save()) throw new Error();
      error.textContent = "";
    } catch {
      error.textContent = "Couldn’t save changes. Keep the panel open.";
    }
  }

  function refresh() {
    const count = rows.filter((row) => row.selected.checked).length;
    controls.hidden = !rows.length;
    run.disabled = !scan && !count;
    run.textContent = scan ? "Stop checking" : "Check selected (" + count + ")";
    for (const row of rows) {
      row.selected.disabled = row.claim.excluded || Boolean(scan);
      row.override.disabled = Boolean(scan);
    }
  }

  for (const claim of claims) {
    const section = node("section", "claim");
    const head = node("div", "claim-head");
    const chip = node("span", "badge");
    const timestamp = link(watchUrl(id, claim.seconds), formatTime(claim.seconds));
    timestamp.setAttribute("aria-label", "Open video at " + timestamp.textContent);
    head.append(chip, timestamp);
    const text = node("p", "claim-text", claim.text);
    const options = node("div", "claim-options");
    const area = node("div");
    section.append(head, text, options, area);
    list.append(section);
    const kind = classify(claim.text, claim.kind);
    chip.textContent = labels[kind];
    if (kind !== "fact") continue;

    const terms = node("label", "fact-terms");
    const selected = node("input");
    selected.type = "checkbox";
    selected.checked = !claim.excluded && !claim.result;
    selected.addEventListener("change", refresh);
    terms.append(selected, node("span", "", claim.query));
    const override = button("", () => {
      claim.excluded = !claim.excluded;
      selected.checked = false;
      if (claim.excluded) delete claim.result;
      update();
      refresh();
      persist();
    });
    options.append(terms, override);
    function update() {
      const key = claim.excluded ? "opinion" : claim.result?.verdict ?? claim.result?.kind ?? kind;
      chip.dataset.verdict = key;
      chip.textContent = key === "supported" && claim.result.sources.length === 1 ? "Source supports claim" : labels[key];
      override.textContent = claim.excluded ? "Undo" : "Mark as opinion";
      terms.hidden = Boolean(claim.excluded);
      displaySources(area, claim.result);
    }
    update();
    rows.push({ claim, selected, override, update });
  }

  if (!rows.length) root.append(node("p", "fact-note", "No claims to check. Nothing sent to source sites."));
  refresh();

  async function search() {
    const targets = rows.filter(({ selected, claim }) => selected.checked && !claim.excluded);
    if (!targets.length || scan || signal.aborted) return;
    scan = new AbortController();
    const active = AbortSignal.any([signal, scan.signal]);
    refresh();
    let completed = 0;
    for (const [index, row] of targets.entries()) {
      if (active.aborted) break;
      try {
        const checked = await checkClaim(row.claim, active, (message) => {
          status.textContent = (index + 1) + " of " + targets.length + " · " + message;
        });
        if (active.aborted) break;
        row.claim.result = checked;
        row.selected.checked = false;
        row.update();
        completed++;
        await persist();
      } catch {
        if (active.aborted) break;
        error.textContent = "Couldn’t check a claim. Select it to retry.";
        break;
      }
    }
    status.textContent = (active.aborted ? "Stopped. " : "") + completed + " of " + targets.length +
      " checked. Select a claim to check again.";
    scan = null;
    refresh();
  }
}
