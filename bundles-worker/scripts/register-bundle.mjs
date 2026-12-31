import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { doiKey, ZENODO_ORIGINS } from "../src/identifiers.js";
import { assertionStatuses, scopes } from "../src/reviews.js";

const { values } = parseArgs({
  options: {
    config: { type: "string", default: "catalog/palmer-penguins.json" },
    record: { type: "string" },
    "persist-to": { type: "string" },
    remote: { type: "boolean" },
    local: { type: "boolean" },
    pause: { type: "boolean" },
  },
});
if (Boolean(values.remote) === Boolean(values.local)) {
  throw new Error("Specify exactly one of --local or --remote.");
}
if ((values.pause && values.record) || (values.remote && values["persist-to"])) {
  throw new Error("Use --pause without --record and --persist-to only with --local.");
}
const { paper, claim, bundle } = JSON.parse(await readFile(values.config, "utf8"));
const paperKey = doiKey(paper.doi);
if (!paperKey || !/^[a-z0-9-]+$/.test(paper.slug) || !/^[a-z0-9-]+$/.test(bundle.id) ||
    !/^[a-z0-9-]+$/.test(claim.key) || !/^[a-f0-9]{64}$/.test(bundle.archive_sha256) ||
    !/^[-\w.]+\.zip$/.test(bundle.archive_name) || !Number.isSafeInteger(bundle.archive_bytes) ||
    bundle.archive_bytes <= 0 || bundle.archive_bytes > 32_000_000) {
  throw new Error("Invalid catalog identifiers or ZIP metadata.");
}
const manifest = bundle.manifest;
const validText = (value) => typeof value === "string" && value.trim().length > 0;
const validItem = (item) => item && /^[a-z][a-z0-9_]{0,63}$/.test(item.key ?? "") &&
  validText(item.label) && Number.isFinite(item.value) &&
  (item.n == null ? !manifest.compare_counts : Number.isSafeInteger(item.n) && item.n >= 0);
if (![paper.title,paper.authors,claim.title,claim.statement,claim.locator,bundle.version].every(validText) ||
    !manifest || ![manifest.method,manifest.result_origin].every(validText) ||
    !Object.hasOwn(scopes,manifest.requested_scope) || !assertionStatuses.includes(manifest.reported_assertion) ||
    !Number.isInteger(manifest.decimal_places) || manifest.decimal_places < 0 || manifest.decimal_places > 12 ||
    typeof manifest.compare_counts !== "boolean" || !Array.isArray(manifest.outcomes) ||
    !manifest.outcomes.length || manifest.outcomes.length > 30 || !manifest.outcomes.every(validItem)) {
  throw new Error("Invalid paper, claim, or bundle manifest.");
}
const outcomes = new Set(manifest.outcomes.map((item) => item.key));
if (outcomes.size !== manifest.outcomes.length || !Array.isArray(manifest.conditions) ||
    !manifest.conditions.length || !manifest.conditions.every((condition) => condition &&
      outcomes.has(condition.outcome) && ["<",">","<=",">=","==","!="].includes(condition.operator) &&
      Number.isFinite(condition.threshold))) {
  throw new Error("Invalid outcome keys or assertion conditions.");
}
const archivePath = resolve(dirname(values.config), bundle.archive_name);
const local = await readFile(archivePath);
function matches(bytes) {
  return bytes.length === bundle.archive_bytes &&
    createHash("sha256").update(bytes).digest("hex") === bundle.archive_sha256;
}
if (!matches(local)) throw new Error("The local ZIP does not match the catalog checksum and size.");

async function fetchArchive(fileUrl) {
  let url = new URL(fileUrl);
  const recordOrigin = url.origin;
  const downloadOrigin = recordOrigin === ZENODO_ORIGINS.sandbox
    ? "https://zenodo-download-test.cern.ch"
    : "https://zenodo-download.cern.ch";
  const signal = AbortSignal.timeout(30000);

  // Zenodo's download URL may redirect to its CERN storage gateway.
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(url.href, {redirect:"manual", signal});
    if (![301,302,303,307,308].includes(response.status)) return response;

    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) throw new Error("Zenodo returned a download redirect without a destination.");
    url = new URL(location,url);
    if ((url.origin !== recordOrigin && url.origin !== downloadOrigin) || url.username || url.password) {
      throw new Error("Zenodo redirected the archive download to an unexpected host.");
    }
  }
  throw new Error("Zenodo returned too many archive download redirects.");
}

let recordUrl = null;
let fileUrl = null;
let versionDoi = null;
let verifiedAt = null;
if (values.record) {
  const url = new URL(values.record);
  const match = url.pathname.match(/^\/records?\/(\d+)\/?$/);
  if (!Object.values(ZENODO_ORIGINS).includes(url.origin) || !match || url.username || url.password) {
    throw new Error("Enter a published Zenodo or Zenodo Sandbox record URL.");
  }
  const id = match[1];
  const response = await fetch(url.origin + "/api/records/" + id, {
    redirect: "error", signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("Zenodo could not confirm the public record. HTTP " + response.status);
  const record = await response.json();
  if (String(record.id) !== id || !record.files?.some((file) => file.key === bundle.archive_name)) {
    throw new Error("The record does not list the exact archive filename.");
  }
  if (url.origin === ZENODO_ORIGINS.production) {
    versionDoi = doiKey(record.doi ?? record.metadata?.doi);
    if (!versionDoi || versionDoi === doiKey(record.conceptdoi)) throw new Error("A version DOI is required.");
  }
  recordUrl = url.origin + "/records/" + id;
  fileUrl = recordUrl + "/files/" + encodeURIComponent(bundle.archive_name) + "?download=1";
  const download = await fetchArchive(fileUrl);
  if (!download.ok || !download.body) {
    throw new Error("The archive is not publicly downloadable. HTTP " + download.status);
  }
  const parts = [];
  let size = 0;
  for await (const part of download.body) {
    size += part.length;
    if (size > bundle.archive_bytes) throw new Error("The deposited archive is larger than expected.");
    parts.push(Buffer.from(part));
  }
  if (!matches(Buffer.concat(parts))) throw new Error("The deposited ZIP does not match the frozen bundle.");
  verifiedAt = new Date().toISOString();
}

function sql(value) {
  if (value === null || value === undefined) return "NULL";
  if (Number.isSafeInteger(value)) return String(value);
  return "'" + String(value).replaceAll("'", "''") + "'";
}
function row(values) {
  return values.map(sql).join(", ");
}
const manifestJson = JSON.stringify({...manifest, source_doi:bundle.source_doi, source_commit:bundle.source_commit, source_sha256:bundle.source_sha256});
const listing = recordUrl ? "listed" : "prepared";
const target = "id=" + sql(bundle.id) + " AND archive_sha256=" + sql(bundle.archive_sha256) +
  " AND paper_key=" + sql(paperKey) + " AND claim_key=" + sql(claim.key) +
  " AND version=" + sql(bundle.version) + " AND supersedes_id IS " + sql(bundle.supersedes_id) +
  " AND manifest=" + sql(manifestJson);
const expressions = values.pause ? [
  "UPDATE bundles SET state='paused' WHERE " + target + ";",
] : [
  "INSERT INTO papers (doi_key,doi,slug,title,authors,year) VALUES (" +
    row([paperKey,paper.doi,paper.slug,paper.title,paper.authors,paper.year]) +
    ") ON CONFLICT(doi_key) DO NOTHING;",
  "INSERT INTO claims (paper_key,claim_key,title,statement,locator) VALUES (" +
    row([paperKey,claim.key,claim.title,claim.statement,claim.locator]) +
    ") ON CONFLICT(paper_key,claim_key) DO NOTHING;",
  "INSERT INTO bundles (id,paper_key,claim_key,version,record_url,version_doi,file_url,archive_sha256,archive_bytes,manifest,state,verified_at,supersedes_id) VALUES (" +
    row([bundle.id,paperKey,claim.key,bundle.version,recordUrl,versionDoi,fileUrl,bundle.archive_sha256,
      bundle.archive_bytes,manifestJson,listing,verifiedAt,bundle.supersedes_id]) + ") " +
    "ON CONFLICT(id) DO UPDATE SET record_url=excluded.record_url,version_doi=excluded.version_doi," +
    "file_url=excluded.file_url,state=excluded.state,verified_at=excluded.verified_at " +
    "WHERE bundles.archive_sha256=excluded.archive_sha256 AND bundles.paper_key=excluded.paper_key " +
    "AND bundles.claim_key=excluded.claim_key AND bundles.version=excluded.version AND bundles.manifest=excluded.manifest AND bundles.supersedes_id IS excluded.supersedes_id " +
    "AND excluded.record_url IS NOT NULL AND (bundles.record_url IS NULL OR bundles.record_url=excluded.record_url);",
];
expressions.push("SELECT id,state,record_url,version_doi FROM bundles WHERE " + target +
  (recordUrl ? " AND record_url=" + sql(recordUrl) : "") + ";");
// A remote file import prints progress and returns ingestion totals instead of SELECT rows.
const run = spawnSync("npx", ["wrangler", "d1", "execute", "DB",
  values.remote ? "--remote" : "--local", "--command", expressions.join("\n"), "--json",
  ...(values["persist-to"] ? ["--persist-to",values["persist-to"]] : [])],
{ encoding:"utf8", env:{...process.env, WRANGLER_SEND_METRICS:"false"} });
if (run.status !== 0) throw new Error(run.stderr || run.error?.message || run.stdout || "Catalog import failed.");

let replies;
try {
  replies = JSON.parse(run.stdout);
} catch (error) {
  throw new Error("Wrangler did not return JSON for the catalog query. Check the bundle in D1 before retrying.", {cause:error});
}
if (!Array.isArray(replies) || !replies.length || replies.some((reply) => reply?.success !== true)) {
  throw new Error("Wrangler did not report a successful catalog query.");
}
const result = replies.at(-1)?.results?.[0];
if (result?.id !== bundle.id || (values.pause ? result.state !== "paused" : recordUrl && result.state !== "listed")) {
  throw new Error("The registered version did not match. Use a new bundle ID and Zenodo record for different files.");
}
console.log(JSON.stringify(result, null, 2));
