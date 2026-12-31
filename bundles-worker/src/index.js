import { seal, readSession, cookie } from "./session.js";
import { doiKey } from "./identifiers.js";
import { archivePending, evidenceIdentifier } from "./archive.js";
import { escape, readFields, validateReview } from "./reviews.js";
import { layout, catalog, paperPage, bundlePage, reviewForm, assessmentPage } from "./views.js";
import { reviewPrivacy } from "./privacy.js";
import { draftRetentionDays, openForTestReview, orcidFlowSeconds, pilotNoticeVersion,
  reviewerSessionSeconds, sandboxArchiveAvailable } from "./pilot.js";

const sessionCookie = "__Host-osinq-bundles-session";
const flowCookie = "__Host-osinq-bundles-flow";
const orcidPattern = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
const bundleColumns = `b.*, p.slug,p.doi AS paper_doi,p.title AS paper_title,p.authors,p.year,
  c.title AS claim_title,c.statement,c.locator,
  (SELECT COUNT(*) FROM assessments a WHERE a.bundle_id=b.id AND a.pilot_notice_version IS NOT NULL
    AND a.published_at IS NOT NULL AND a.withdrawn_at IS NULL) AS reviews`;
const bundleTables = `FROM bundles b JOIN papers p ON p.doi_key=b.paper_key
  JOIN claims c ON c.paper_key=b.paper_key AND c.claim_key=b.claim_key`;

function db(env, sql, ...args) {
  return env.DB.prepare(sql).bind(...args);
}

function headers(type, cookies = []) {
  const values = new Headers({
    "Content-Type":type,
    "Cache-Control":"no-store", "Referrer-Policy":"same-origin", "X-Content-Type-Options":"nosniff",
    "Content-Security-Policy":"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self'; font-src 'self'; img-src 'self'",
  });
  for (const value of cookies) values.append("Set-Cookie", value);
  return values;
}

function page(title, body, status = 200) {
  return new Response(layout(title,body),{status,headers:headers("text/html; charset=utf-8")});
}

function problem(status, message) {
  return page("OSINQ Bundles",`<section class="intro"><h1>OSINQ Bundles</h1><p>${escape(message)}</p><p><a href="/">Browse evidence bundles</a></p></section>`,status);
}

function redirect(location, cookies = []) {
  const values = headers("text/plain",cookies);
  values.set("Location",location);
  return new Response(null,{status:303,headers:values});
}

function orcidOrigin(env) {
  return env.ORCID_MODE === "sandbox" ? "https://sandbox.orcid.org" : "https://orcid.org";
}

function configured(env) {
  return Boolean(env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET &&
    env.SESSION_SECRET?.length >= 32 && env.REVIEWER_ID_SECRET?.length >= 32);
}

function getBundle(env,id) {
  return db(env,"SELECT " + bundleColumns + " " + bundleTables + " WHERE b.id=?",id).first();
}

async function startSession(env, bundle) {
  if (!configured(env)) return problem(503,"Reviewer sign-in is currently unavailable.");
  const state = crypto.randomUUID();
  const flow = await seal(env.SESSION_SECRET,"flow",{state,bundle},orcidFlowSeconds);
  const target = new URL("/oauth/authorize",orcidOrigin(env));
  target.search = new URLSearchParams({
    client_id:env.ORCID_CLIENT_ID,response_type:"code",scope:"/authenticate",
    redirect_uri:env.APP_ORIGIN + "/orcid/callback",state,
  });
  return redirect(target.href,[cookie(flowCookie,flow,orcidFlowSeconds)]);
}

async function reviewerKey(secret, orcid) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const value = await crypto.subtle.sign("HMAC",key,encoder.encode("osinq-bundles/reviewer/" + orcid));
  return Array.from(new Uint8Array(value), (byte) => byte.toString(16).padStart(2,"0")).join("");
}

async function finishSession(request, env, url) {
  if (!configured(env)) return problem(503,"Reviewer sign-in is currently unavailable.");
  const flow = await readSession(request,env.SESSION_SECRET,flowCookie,"flow");
  const code = url.searchParams.get("code");
  if (!flow || url.searchParams.get("state") !== flow.state || !code || code.length > 1024) {
    return problem(400,"The sign-in request expired or was cancelled. Start again from the bundle page.");
  }
  const response = await fetch(orcidOrigin(env)+"/oauth/token",{
    method:"POST", headers:{Accept:"application/json"}, redirect:"error", signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id:env.ORCID_CLIENT_ID,client_secret:env.ORCID_CLIENT_SECRET,
      grant_type:"authorization_code",code,redirect_uri:env.APP_ORIGIN+"/orcid/callback"}),
  });
  if (!response.ok) return problem(502,"ORCID could not complete sign-in. Please try again.");
  const { orcid } = await response.json();
  if (typeof orcid !== "string" || !orcidPattern.test(orcid)) return problem(502,"ORCID did not confirm an iD.");
  const reviewer = await reviewerKey(env.REVIEWER_ID_SECRET,orcid);
  const now = new Date().toISOString();
  await db(env,`INSERT INTO reviewers (id,created_at,last_signed_in_at) VALUES (?,?,?)
    ON CONFLICT(id) DO UPDATE SET last_signed_in_at=excluded.last_signed_in_at`,reviewer,now,now).run();
  const session = await seal(env.SESSION_SECRET,"reviewer",{reviewer},reviewerSessionSeconds);
  return redirect("/bundles/"+flow.bundle+"/review",[cookie(flowCookie,"",0),cookie(sessionCookie,session,reviewerSessionSeconds)]);
}

async function formBody(request) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded" || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 16000) { await reader.cancel(); return null; }
      text += decoder.decode(value,{stream:true});
    }
    return new URLSearchParams(text + decoder.decode());
  } finally { reader.releaseLock(); }
}

async function reviewerPage(request, env, bundle) {
  if (!openForTestReview(bundle)) return problem(409,"Only listed Zenodo Sandbox bundles accept test assessments.");
  const root = "/bundles/" + bundle.id + "/review";
  const session = await readSession(request,env.SESSION_SECRET,sessionCookie,"reviewer");
  if (!session) {
    if (request.method === "POST") return problem(401,"Sign in again before saving or publishing your assessment.");
    return page("Sign in to review",`<section class="intro"><p class="eyebrow">Private reviewer sign-in</p><h1>Review this bundle</h1><p>${escape(bundle.claim_title)}</p>
    <p>This proof of concept accepts test submissions only. Sign in with ORCID to keep a private draft and use a generated alias if you publish.</p>
    <p><a href="/privacy">Read the review privacy notice</a>.</p>
    <a class="button" href="/orcid/start?bundle=${encodeURIComponent(bundle.id)}">Sign in with ORCID</a></section>`);
  }
  const manifest = JSON.parse(bundle.manifest);
  const lookup = () => db(env,"SELECT id,public_credit,draft_json,published_at,withdrawn_at,pilot_notice_version FROM assessments WHERE reviewer_id=? AND bundle_id=?",
    session.reviewer,bundle.id).first();
  let row = await lookup();
  const draft = row?.draft_json ? JSON.parse(row.draft_json) : null;
  if (row?.published_at) {
    return row.withdrawn_at || !row.pilot_notice_version
      ? problem(409,"This assessment is unavailable. Use the privacy contact link to request a correction or removal.")
      : redirect("/assessments/" + row.id);
  }
  if (request.method === "GET") return page("Review this bundle",reviewForm(bundle,manifest,draft?.fields ?? {}));
  const form = await formBody(request);
  if (!form) return problem(400,"Submit the review from its form.");
  const intent = form.get("intent");
  if (!["save","preview","publish"].includes(intent)) return problem(400,"Choose a review action.");

  if (intent === "publish") {
    if (!draft?.preview || draft.noticeVersion !== pilotNoticeVersion || form.get("preview") !== draft.token) {
      return page("Review this bundle",reviewForm(bundle,manifest,draft?.fields ?? {},["Preview the current draft before publishing."]),409);
    }
    const archive = form.get("sandbox_archive") === "yes";
    const archiveAvailable = sandboxArchiveAvailable(env);
    const issues = [];
    if (form.get("test_publish") !== "yes") issues.push("Confirm that you want to publish this test assessment.");
    if (archive && !archiveAvailable) issues.push("Zenodo Sandbox archiving is currently unavailable. You can publish this test on OSINQ.");
    if (issues.length) {
      return page("Review this bundle",reviewForm(bundle,manifest,draft.fields,issues,
        {token:draft.token,report:draft.preview,archiveAvailable}),422);
    }

    const now = new Date().toISOString();
    const snapshot = JSON.stringify({...draft.preview, test_submission:true, sandbox_archive_requested:archive});
    // A racing request may queue an archive only if its own confirmed snapshot won the update.
    await env.DB.batch([
      db(env,`UPDATE assessments SET public_json=?,published_at=?,draft_json=NULL,draft_updated_at=NULL,pilot_notice_version=?
        WHERE id=? AND reviewer_id=? AND published_at IS NULL AND draft_json=?
        AND EXISTS(SELECT 1 FROM bundles WHERE id=? AND state='listed' AND record_url=? AND version_doi IS NULL)`,
        snapshot,now,pilotNoticeVersion,row.id,session.reviewer,row.draft_json,bundle.id,bundle.record_url),
      ...(archive ? [db(env,`INSERT OR IGNORE INTO assessment_archives (assessment_id,state,provider_mode,sandbox_reference)
        SELECT id,'pending','sandbox',? FROM assessments WHERE id=? AND published_at=? AND public_json=? AND withdrawn_at IS NULL`,
        crypto.randomUUID(),row.id,now,snapshot)] : []),
    ]);
    row = await lookup();
    if (!row?.published_at) return problem(409,"The review changed before publication. Open the draft again.");
    return redirect("/assessments/" + row.id);
  }

  const fields = readFields(form,manifest);
  if (!row) {
    const id = crypto.randomUUID();
    await db(env,"INSERT OR IGNORE INTO assessments (id,reviewer_id,bundle_id,public_credit,draft_updated_at) VALUES (?,?,?,?,?)",
      id,session.reviewer,bundle.id,"Reviewer " + id.replaceAll("-","").slice(0,8),new Date().toISOString()).run();
    row = await lookup();
  }
  if (row.published_at) return redirect("/assessments/" + row.id);
  const {issues,report} = validateReview(fields,manifest,row.public_credit);
  const preview = intent === "preview" && !issues.length;
  const token = preview ? crypto.randomUUID() : null;
  await db(env,"UPDATE assessments SET draft_json=?,draft_updated_at=? WHERE id=? AND published_at IS NULL",
    JSON.stringify({fields,token,preview:preview ? report : null,noticeVersion:pilotNoticeVersion}),new Date().toISOString(),row.id).run();
  if (intent === "save") return redirect(root);
  return page("Review this bundle",reviewForm(bundle,manifest,fields,issues,preview ? {token,report,archiveAvailable:sandboxArchiveAvailable(env)} : null),issues.length ? 422 : 200);
}

async function routes(request, env) {
  const url = new URL(request.url);
  if (url.origin !== env.APP_ORIGIN) return problem(421,"This address is unavailable.");
  if (request.method === "POST" && request.headers.get("Origin") !== url.origin) return problem(403,"Submit from OSINQ Bundles.");
  const {pathname} = url;
  if (pathname === "/" && request.method === "GET") {
    const query = (url.searchParams.get("q") ?? "").trim().slice(0,160);
    const search = "%" + query.toLowerCase().replace(/[\\%_]/g,"\\$&") + "%";
    const {results} = await db(env,"SELECT " + bundleColumns + " " + bundleTables +
      ` WHERE (?= '' OR p.doi_key=? OR lower(p.title) LIKE ? ESCAPE '\\' OR lower(c.title) LIKE ? ESCAPE '\\')
      ORDER BY p.title,c.title,b.version LIMIT 200`,query,doiKey(query),search,search).all();
    const groups = new Map();
    for (const row of results) {
      if (!groups.has(row.paper_key)) groups.set(row.paper_key,{paper:{slug:row.slug,doi:row.paper_doi,title:row.paper_title,authors:row.authors},bundles:[]});
      groups.get(row.paper_key).bundles.push(row);
    }
    return page("Browse evidence bundles",catalog([...groups.values()],query));
  }
  if (pathname === "/orcid/start" && request.method === "GET") {
    const id = url.searchParams.get("bundle");
    if (!id || !/^[a-z0-9-]+$/.test(id)) return problem(404,"Bundle not found.");
    const bundle = await getBundle(env,id);
    return openForTestReview(bundle) ? startSession(env,bundle.id) : problem(404,"Bundle not open for test review.");
  }
  if (pathname === "/orcid/callback" && request.method === "GET") return finishSession(request,env,url);
  if (pathname === "/sign-out" && request.method === "POST") return redirect("/",[cookie(sessionCookie,"",0)]);
  if (pathname === "/privacy" && request.method === "GET") return page("Review privacy",reviewPrivacy());

  const paperMatch = pathname.match(/^\/papers\/([a-z0-9-]+)$/);
  if (paperMatch && request.method === "GET") {
    const paper = await db(env,"SELECT * FROM papers WHERE slug=?",paperMatch[1]).first();
    if (!paper) return problem(404,"Paper not found.");
    const {results} = await db(env,"SELECT "+bundleColumns+" "+bundleTables+" WHERE b.paper_key=? ORDER BY c.title,b.version",paper.doi_key).all();
    return page(paper.title,paperPage(paper,results));
  }
  const bundleMatch = pathname.match(/^\/bundles\/([a-z0-9-]+)(\/review)?$/);
  if (bundleMatch && (request.method === "GET" || (bundleMatch[2] && request.method === "POST"))) {
    const bundle = await getBundle(env,bundleMatch[1]);
    if (!bundle) return problem(404,"Bundle not found.");
    if (bundleMatch[2]) return reviewerPage(request,env,bundle);
    const {results} = await db(env,`SELECT a.id,a.public_json,x.state AS archive_state FROM assessments a
      LEFT JOIN assessment_archives x ON x.assessment_id=a.id WHERE a.bundle_id=? AND a.pilot_notice_version IS NOT NULL AND a.withdrawn_at IS NULL AND a.published_at IS NOT NULL
      ORDER BY a.published_at,a.id`,bundle.id).all();
    const manifest = JSON.parse(bundle.manifest);
    return page(bundle.claim_title,bundlePage({...bundle,source_doi:manifest.source_doi},manifest,
      results.map((row)=>({...row,data:JSON.parse(row.public_json)}))));
  }
  const reportMatch = pathname.match(/^\/assessments\/([a-f0-9-]{36})(\.json)?$/);
  if (reportMatch && request.method === "GET") {
    const row = await db(env,`SELECT a.id,a.bundle_id,a.public_json,a.published_at,x.state AS archive_state,
      x.doi AS archive_doi,x.record_url AS archive_url FROM assessments a LEFT JOIN assessment_archives x ON x.assessment_id=a.id
      WHERE a.id=? AND a.published_at IS NOT NULL AND a.pilot_notice_version IS NOT NULL AND a.withdrawn_at IS NULL`,reportMatch[1]).first();
    if (!row) return problem(404,"Published assessment not found.");
    const bundle = await getBundle(env,row.bundle_id);
    const report = JSON.parse(row.public_json);
    if (reportMatch[2]) return new Response(JSON.stringify({...report,...evidenceIdentifier(bundle,row.id),
      published_at:row.published_at,archive:{state:row.archive_state,doi:row.archive_doi,url:row.archive_url}},null,2),
      {headers:headers("application/json; charset=utf-8")});
    return page("Public assessment",assessmentPage(bundle,JSON.parse(bundle.manifest),row,report));
  }
  return problem(404,"This page could not be found.");
}

export async function pruneDrafts(env, now = Date.now()) {
  const cutoff = new Date(now - draftRetentionDays * 86400000).toISOString();
  await env.DB.batch([
    db(env,`DELETE FROM assessments WHERE published_at IS NULL AND draft_updated_at < ?`,cutoff),
    db(env,`DELETE FROM reviewers WHERE last_signed_in_at < ?
      AND NOT EXISTS(SELECT 1 FROM assessments WHERE reviewer_id=reviewers.id)`,cutoff),
  ]);
}

export default {
  async fetch(request,env) {
    try { return await routes(request,env); }
    catch (error) { console.error("Bundles request failed",error.name);return problem(503,"Please try again in a moment."); }
  },
  scheduled(event,env,ctx) {
    ctx.waitUntil(archivePending(env));
    if (event.cron === "17 3 * * *") ctx.waitUntil(pruneDrafts(env));
  },
};
