import { doiUrl, ZENODO_ORIGINS } from "./identifiers.js";
import { sandboxArchiveAvailable } from "./pilot.js";

function statement(db, sql, ...args) {
  return db.prepare(sql).bind(...args);
}

export function evidenceIdentifier(bundle, assessmentId) {
  return {
    assessment_id: assessmentId, paper_doi: bundle.paper_doi, claim_id: bundle.claim_key,
    bundle_id: bundle.id, bundle_version: bundle.version, bundle_version_doi: bundle.version_doi ?? null,
    bundle_record_url: bundle.record_url, bundle_sha256: bundle.archive_sha256,
  };
}

function api(origin, token) {
  return async (path, method = "GET", data, contentType = "application/json") => {
    const url = new URL(path, origin);
    if (url.origin !== origin || !url.pathname.startsWith("/api/")) throw new Error("Untrusted Zenodo API location");
    const response = await fetch(url.href, {
      method,
      headers: { Authorization:"Bearer " + token, Accept:"application/json", "User-Agent":"OSINQ-Bundles/0.1 (+https://osinq.org/)",
        ...(data === undefined ? {} : { "Content-Type":contentType }) },
      body:data, redirect:"error", signal:AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error("Zenodo HTTP " + response.status);
    return response.json();
  };
}

const deposits = "/api/deposit/depositions";

async function archiveOne(env, job) {
  const origin = ZENODO_ORIGINS.sandbox;
  const call = api(origin,env.ZENODO_TOKEN);
  const reference = "OSINQ Sandbox archive reference " + job.sandbox_reference;
  const report = JSON.parse(job.public_json);
  const metadata = {
    title:"OSINQ test assessment of " + job.claim_title,
    upload_type:"publication", publication_type:"report", access_right:"open",
    description:"Test-only proof-of-concept output. " + reference,
    creators:[{name:"OSINQ Network prototype"}],
    publication_date:new Date().toISOString().slice(0,10),
    license:report.license.toLowerCase(),
    related_identifiers:[
      { identifier:job.record_url, relation:"reviews" },
      { identifier:doiUrl(job.paper_doi), relation:"references" },
    ],
  };
  // Allowlist submitted fields. The external record carries no reviewer credit or OSINQ assessment ID.
  const evidence = evidenceIdentifier(job);
  delete evidence.assessment_id;
  const artifact = {
    ...evidence, test_submission:true, schema_version:report.schema_version,
    review_scope:report.review_scope, review_outcome:report.review_outcome,
    observed_assertion:report.observed_assertion, assertion_matches:report.assertion_matches,
    prior_assessments_consulted:report.prior_assessments_consulted, independence:report.independence,
    limitations:report.limitations, license:report.license, comparisons:report.comparisons,
  };
  let id = job.draft_id;
  if (!id && job.create_started) {
    // The test archive reference identifies a deposit even if the create response was lost.
    const candidates = await call(deposits + "?page=1&size=100&sort=mostrecent");
    const found = candidates.filter((item) => item.metadata?.description?.includes(reference));
    if (found.length !== 1 || !Number.isSafeInteger(found[0].id)) {
      await statement(env.DB,"UPDATE assessment_archives SET state='needs_recovery', last_error=?, lease_until=0 WHERE assessment_id=?",
        "Confirm the existing deposition before retrying.",job.assessment_id).run();
      return;
    }
    id = found[0].id;
  }
  let deposit;
  if (!id) {
    await statement(env.DB,"UPDATE assessment_archives SET create_started=1 WHERE assessment_id=?",job.assessment_id).run();
    deposit = await call(deposits,"POST",JSON.stringify({metadata}));
    if (!Number.isSafeInteger(deposit.id)) throw new Error("Zenodo did not return a deposition ID");
    id = deposit.id;
  }
  await statement(env.DB,"UPDATE assessment_archives SET draft_id=? WHERE assessment_id=?",id,job.assessment_id).run();
  deposit ??= await call(deposits + "/" + id);
  if (deposit.submitted !== true) {
    await call(deposits + "/" + id,"PUT",JSON.stringify({metadata}));
    const bucket = new URL(deposit.links.bucket);
    if (bucket.origin !== origin || !bucket.pathname.startsWith("/api/files/")) throw new Error("Untrusted Zenodo upload bucket");
    await call(bucket.pathname.replace(/\/$/,"") + "/assessment.json","PUT",
      JSON.stringify(artifact,null,2) + "\n","application/octet-stream");
    const visible = await statement(env.DB,"SELECT id FROM assessments WHERE id=? AND withdrawn_at IS NULL",job.assessment_id).first();
    // A withdrawn job keeps its external draft ID so the operator can reconcile it.
    if (!visible) return;
    deposit = await call(deposits + "/" + id + "/actions/publish","POST");
  }
  if (deposit.submitted !== true) throw new Error("Zenodo publication pending");
  const recordId = Number(deposit.record_id ?? deposit.id);
  if (!Number.isSafeInteger(recordId) || recordId <= 0) throw new Error("Missing published record ID");
  await statement(env.DB,`UPDATE assessment_archives SET state='archived',doi=NULL,record_url=?,lease_until=0,last_error=NULL
    WHERE assessment_id=?`,origin + "/records/" + recordId,job.assessment_id).run();
}

export async function archivePending(env, now = Date.now()) {
  if (!sandboxArchiveAvailable(env)) return;
  const job = await statement(env.DB,`SELECT x.*, a.public_json, a.published_at, b.id, b.claim_key, b.version,
    b.version_doi, b.record_url, b.archive_sha256, c.title AS claim_title, p.doi AS paper_doi
    FROM assessment_archives x JOIN assessments a ON a.id=x.assessment_id JOIN bundles b ON b.id=a.bundle_id
    JOIN claims c ON c.paper_key=b.paper_key AND c.claim_key=b.claim_key JOIN papers p ON p.doi_key=b.paper_key
    WHERE x.state IN ('pending','retry_pending') AND x.provider_mode='sandbox' AND x.sandbox_reference IS NOT NULL
      AND a.pilot_notice_version IS NOT NULL AND a.withdrawn_at IS NULL AND x.next_attempt<=? AND x.lease_until<=?
      AND b.version_doi IS NULL AND b.record_url LIKE 'https://sandbox.zenodo.org/records/%'
    ORDER BY x.next_attempt,a.published_at LIMIT 1`,now,now).first();
  if (!job) return;
  const lease = await statement(env.DB,`UPDATE assessment_archives SET lease_until=? WHERE assessment_id=? AND lease_until<=?
    AND state IN ('pending','retry_pending')
    AND EXISTS(SELECT 1 FROM assessments WHERE id=assessment_id AND withdrawn_at IS NULL)`,now + 180000,job.assessment_id,now).run();
  if (!lease.meta.changes) return;
  try {
    await archiveOne(env,job);
  } catch (error) {
    const note = /^Zenodo HTTP \d{3}$/.test(error.message) ? error.message : "Zenodo archive retry pending";
    await statement(env.DB,"UPDATE assessment_archives SET state='retry_pending', last_error=?, next_attempt=?, lease_until=0 WHERE assessment_id=?",
      note,now + 300000,job.assessment_id).run();
  }
}
