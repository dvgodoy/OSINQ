import { doiUrl } from "./identifiers.js";
import { openForTestReview } from "./pilot.js";
import { assertionStatuses, escape as e, licenses, limitationLabels, scopes, verdicts } from "./reviews.js";

export function layout(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)} | OSINQ Bundles</title><link rel="icon" href="/mark.png"><link rel="stylesheet" href="/styles.css"></head>
<body><a class="skip" href="#main">Skip to content</a>
<header><nav class="shell"><a href="/" class="brand"><img src="/mark.png" width="36" height="36" alt=""> <span>OSINQ <small>Bundles</small></span></a><a href="https://osinq.org/">OSINQ Network</a></nav></header>
<main id="main" class="shell">${body}</main>
<footer class="shell"><span>Open Scientific Inquiry Network</span><a href="/privacy">Review privacy</a><a href="https://osinq.org/disclaimer.html">Disclaimer</a></footer>
</body></html>`;
}

const paperPath = (row) => "/papers/" + encodeURIComponent(row.slug);
const bundlePath = (row) => "/bundles/" + encodeURIComponent(row.id);
const assessPath = (id) => "/assessments/" + encodeURIComponent(id);

function bundleCard(row) {
  return `<article class="card"><p class="eyebrow">${openForTestReview(row) ? "Open for test review" : row.state === "listed" ? "Browse evidence" : row.state === "paused" ? "Listing paused" : "Deposit pending"}</p>
  <h3><a href="${bundlePath(row)}">${e(row.claim_title)}</a></h3>
  <p>${e(displayScope(JSON.parse(row.manifest).requested_scope))}</p>
  <p>${e(row.locator)} · Version ${e(row.version)} · ${row.reviews} ${row.reviews === 1 ? "assessment" : "assessments"}</p>
  <a class="text-link" href="${bundlePath(row)}">View bundle <span aria-hidden="true">→</span></a></article>`;
}

export function catalog(groups, query) {
  return `<section class="intro"><p class="eyebrow">Test-only proof of concept</p><h1>Browse evidence bundles</h1>
  <p>Try the proposed review workflow on a published claim. Each submission is a test linked to the exact evidence version.</p>
  <form class="search" method="get" action="/"><label for="q">Find a paper or claim</label><div><input id="q" name="q" maxlength="160" value="${e(query)}" placeholder="Paper title, DOI, or claim"><button>Search</button></div></form></section>
  ${groups.length ? groups.map((group) => `<section class="paper-group"><div class="group-title"><h2><a href="${paperPath(group.paper)}">${e(group.paper.title)}</a></h2>
  <p>${e(group.paper.authors)} · <a href="${e(doiUrl(group.paper.doi))}">${e(group.paper.doi)}</a></p></div>
  <div class="cards">${group.bundles.map(bundleCard).join("")}</div></section>`).join("") : '<p class="notice">No bundles match this search.</p>'}`;
}

export function paperPage(paper, bundles) {
  return `<a class="back" href="/">All papers</a><section class="intro"><p class="eyebrow">Research paper</p>
  <h1>${e(paper.title)}</h1><p>${e(paper.authors)} · ${e(paper.year)}</p>
  <a href="${e(doiUrl(paper.doi))}">${e(paper.doi)}</a></section>
  <h2>Claims and evidence</h2><div class="cards">${bundles.map(bundleCard).join("") || "<p>No bundles are listed for this paper.</p>"}</div>`;
}

export function displayScope(value) { return scopes[value] ?? value; }
export function displayOutcome(value) { return verdicts[value] ?? value; }

export function bundlePage(bundle, manifest, reports) {
  const deposit = bundle.state === "listed";
  const open = openForTestReview(bundle);
  const recordId = bundle.version_doi || (bundle.record_url ? "Zenodo Sandbox record" : "Deposit pending");
  return `<a class="back" href="${paperPath(bundle)}">${e(bundle.paper_title)}</a>
<section class="intro"><p class="eyebrow">${e(bundle.locator)} · Version ${e(bundle.version)}</p><h1>${e(bundle.claim_title)}</h1><p>${e(bundle.statement)}</p>
${bundle.supersedes_id ? `<p><a href="${bundlePath({id:bundle.supersedes_id})}">Previous evidence version</a></p>` : ""}
<div class="actions">${deposit ? `${open ? `<a class="button" href="${bundlePath(bundle)}/review">Start or continue test review</a>` : ""}<a class="button secondary" href="${e(bundle.file_url)}">Download from Zenodo</a>` : `<p class="notice">${bundle.state === "paused" ? "This archive listing is paused." : "The evidence deposit is being prepared. Review opens once the exact ZIP is available on Zenodo."}</p>`}</div></section>
<section class="panel"><h2>Evidence to check</h2><p>${e(manifest.method)}</p><p><strong>Result origin</strong> ${e(manifest.result_origin)}</p>
<p><strong>Requested scope</strong> ${e(displayScope(manifest.requested_scope))} · Compare numerical outcomes to ${manifest.decimal_places} decimal places${manifest.compare_counts ? " and compare sample counts" : ""}.</p>
<div class="table-wrap"><table><thead><tr><th>Outcome</th><th>Reported value${manifest.unit ? " (" + e(manifest.unit) + ")" : ""}</th><th>Observations</th></tr></thead><tbody>
${manifest.outcomes.map((item) => `<tr><th scope="row">${e(item.label)}</th><td>${e(item.value)}</td><td>${e(item.n ?? "—")}</td></tr>`).join("")}</tbody></table></div>
<p><strong>Reported assertion</strong> ${e(manifest.reported_assertion)}</p>
<details><summary>Assertion and provenance</summary><ul>${manifest.conditions.map((c)=>`<li><code>${e(c.outcome)} ${e(c.operator)} ${e(c.threshold)}</code></li>`).join("")}</ul>
<p>Bundle SHA-256 <code>${e(bundle.archive_sha256)}</code></p>
${manifest.source_commit ? `<p>Source commit <code>${e(manifest.source_commit)}</code></p>` : ""}
${manifest.source_sha256 ? `<p>Source data SHA-256 <code>${e(manifest.source_sha256)}</code></p>` : ""}
${manifest.resources ? `<p><strong>Resources</strong> ${e(manifest.resources)}</p>` : ""}
${manifest.evidence_license ? `<p><strong>Evidence licenses</strong> ${e(manifest.evidence_license)}</p>` : ""}
<p>${bundle.record_url ? `<a href="${e(bundle.record_url)}">${e(recordId)}</a>` : e(recordId)} · ${bundle.source_doi ? `<a href="${e(doiUrl(bundle.source_doi))}">Source data release</a>` : ""}</p></details></section>
<section class="results"><h2>Published test assessments</h2>${reports.length ? `<div class="cards">${reports.map(({id,data,archive_state})=>`<article class="card"><h3><a href="${assessPath(id)}">${e(displayOutcome(data.review_outcome))} · ${e(displayScope(data.review_scope))}</a></h3><p>${e(data.public_credit)}${archive_state && archive_state !== "archived" ? " · Archive pending" : ""}</p></article>`).join("")}</div>` : "<p>Test assessments appear here after reviewers publish them.</p>"}</section>`;
}

function select(name, choices, current, label) {
  return `<label for="${name}">${e(label)}</label><select id="${name}" name="${name}"><option value="">Choose one</option>${Object.entries(choices).map(([v,label])=>`<option value="${e(v)}"${current === v ? " selected" : ""}>${e(label)}</option>`).join("")}</select>`;
}

export function reviewForm(bundle, manifest, fields, issues = [], preview = null) {
  const action = bundlePath(bundle) + "/review";
  const fieldsByKey = new Map((fields.observations || []).map((row)=>[row.key,row]));
  return `<a class="back" href="${bundlePath(bundle)}">Back to evidence</a><section class="intro"><p class="eyebrow">Test-only proof of concept</p><h1>Review this bundle</h1>
  <p>${e(bundle.claim_title)} · Version ${e(bundle.version)}</p></section>
  ${issues.length ? `<div class="notice error" role="alert"><ul>${issues.map((msg)=>"<li>"+e(msg)+"</li>").join("")}</ul></div>` : ""}
  ${preview ? `<section class="panel preview" id="preview"><h2>Public preview</h2>${reportBody(preview.report, manifest)}
  <p>Publishing creates a public test report and downloadable JSON under the alias and reuse license shown. Anyone can copy it. Use the <a href="/privacy">review privacy notice</a> to learn how to withdraw or request removal.</p>
  <form method="post" action="${action}"><input type="hidden" name="preview" value="${e(preview.token)}">
  <label class="check"><input type="checkbox" name="test_publish" value="yes" required> I consent to public display of this test assessment under the alias and license shown. I have the right to submit these test results and have included no personal or confidential information in them.</label>
  ${preview.archiveAvailable ? `<label class="check"><input type="checkbox" name="sandbox_archive" value="yes"> Also publish a copy of the structured results in Zenodo Sandbox. The public test deposit uses project credit, may be copied, and can leave citation metadata after removal.</label>` : ""}
  <button name="intent" value="publish">Publish test assessment</button></form></section>` : ""}
  <form class="panel review-form" method="post" action="${action}">
  <h2>What did you check?</h2>
  ${select("scope",scopes,fields.scope,"Review scope")}
  ${select("outcome",verdicts,fields.outcome,"Assessment outcome")}
  ${select("observed_assertion",Object.fromEntries(assertionStatuses.map((x)=>[x,x])),fields.observed_assertion,"Assertion result you observed")}
  <fieldset><legend>Measured outcomes</legend><p>Record the values you checked. Leave unavailable cells blank.</p>
  <div class="measurements">${manifest.outcomes.map((outcome)=>{const entry=fieldsByKey.get(outcome.key)??{};return `<div><strong>${e(outcome.label)}</strong><label for="value_${e(outcome.key)}">Value${manifest.unit ? " (" + e(manifest.unit) + ")" : ""}</label><input id="value_${e(outcome.key)}" name="value_${e(outcome.key)}" inputmode="decimal" value="${e(entry.value)}"><label for="n_${e(outcome.key)}">Count</label><input id="n_${e(outcome.key)}" name="n_${e(outcome.key)}" inputmode="numeric" value="${e(entry.n)}"></div>`;}).join("")}</div>
  </fieldset><fieldset><legend>Limitations</legend>
  ${Object.entries(limitationLabels).map(([id,label])=>`<label class="check"><input type="checkbox" name="limitation" value="${e(id)}"${fields.limitations?.includes(id) ? " checked" : ""}> ${e(label)}</label>`).join("")}</fieldset>
  ${select("prior",{yes:"Yes",no:"No"},fields.prior,"Did you consult other assessments?")}
  <label class="check"><input type="checkbox" name="independence" value="yes"${fields.independence ? " checked" : ""}> I did not prepare this bundle and can assess it independently.</label>
  ${select("license",licenses,fields.license,"Public license")}
  <div class="actions"><button name="intent" value="preview">Preview public report</button><button class="secondary" name="intent" value="save">Save draft</button></div>
  </form><form class="sign-out" action="/sign-out" method="post"><button class="secondary">Sign out</button></form>`;
}

function reportBody(data, manifest) {
  return `<p><strong>${e(displayOutcome(data.review_outcome))}</strong> · ${e(displayScope(data.review_scope))}</p>
  <p>${e(data.public_credit)} · ${e(licenses[data.license])} · Independence self-declared</p>
  <p><strong>Prior assessments consulted</strong> ${data.prior_assessments_consulted ? "Yes" : "No"} · <strong>Observed assertion</strong> ${e(data.observed_assertion ?? "Unavailable")}</p>
  <div class="table-wrap"><table><thead><tr><th>Outcome</th><th>Observed value${manifest.unit ? " (" + e(manifest.unit) + ")" : ""}</th><th>Observed count</th><th>Value matches</th></tr></thead>
  <tbody>${data.comparisons.map((row,index)=>`<tr><th scope="row">${e(manifest.outcomes[index].label)}</th><td>${e(row.value ?? "—")}</td><td>${e(row.n ?? "—")}</td><td>${row.value_matches === null ? "—" : row.value_matches ? "Yes" : "No"}</td></tr>`).join("")}</tbody></table></div>
  ${data.limitations.length ? `<p><strong>Limitations</strong> ${data.limitations.map((key)=>e(limitationLabels[key])).join(" · ")}</p>` : ""}
  `;
}

export function assessmentPage(bundle, manifest, row, report) {
  const status = row.archive_state === "archived"
    ? `<a href="${e(row.archive_url)}">${e(row.archive_doi ?? "Zenodo Sandbox assessment")}</a>`
    : row.archive_state === "needs_recovery" ? "Archive needs reconciliation" : row.archive_state ? "Archive pending" : "Published on OSINQ only";
  return `<a class="back" href="${bundlePath(bundle)}">${e(bundle.claim_title)}</a><section class="intro"><p class="eyebrow">Public test assessment</p><h1>${e(displayOutcome(report.review_outcome))}</h1>
  <p>Evidence bundle version ${e(bundle.version)} · ${e(row.published_at.slice(0,10))}</p>
  <p>Assessment archive · ${status}</p></section>
  <section class="panel"><h2>What the reviewer checked</h2>${reportBody(report,manifest)}</section>
  <p class="review-json"><a href="${assessPath(row.id)}.json">Download assessment JSON</a></p>
  <p><a href="https://support.osinq.org/contact?topic=assessment">Report this assessment or request a correction</a>. Include this report’s URL.</p>`;
}
