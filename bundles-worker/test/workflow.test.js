import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import worker, { pruneDrafts } from "../src/index.js";
import { archivePending } from "../src/archive.js";

const origin = "https://bundles.osinq.org";
const pilot = JSON.parse(readFileSync(new URL("../catalog/palmer-penguins.json",import.meta.url)));
const migration = readFileSync(new URL("../migrations/0001_catalog.sql",import.meta.url),"utf8");

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  sqlite.exec(readFileSync(new URL("../migrations/0002_test_reviews.sql",import.meta.url),"utf8"));
  const {paper,claim,bundle} = pilot;
  const paperKey = paper.doi.toLowerCase();
  sqlite.prepare("INSERT INTO papers VALUES (?,?,?,?,?,?)").run(paperKey,paper.doi,paper.slug,paper.title,paper.authors,paper.year);
  const newClaim = sqlite.prepare("INSERT INTO claims VALUES (?,?,?,?,?)");
  newClaim.run(paperKey,claim.key,claim.title,claim.statement,claim.locator);
  newClaim.run(paperKey,"species-counts","Observation counts by species","Illustrative second claim","Table 2");
  const addBundle = sqlite.prepare(`INSERT INTO bundles (id,paper_key,claim_key,version,record_url,file_url,
    archive_sha256,archive_bytes,manifest,state,verified_at) VALUES (?,?,?,?,?,?,?,?,?,'listed',?)`);
  for (const [id,key,record] of [[bundle.id,claim.key,123],["species-counts-v1","species-counts",124]]) {
    addBundle.run(id,paperKey,key,"1","https://sandbox.zenodo.org/records/"+record,
      "https://sandbox.zenodo.org/records/"+record+"/files/evidence.zip",bundle.archive_sha256,bundle.archive_bytes,
      JSON.stringify({...bundle.manifest,source_doi:bundle.source_doi}),"2026-12-30T12:00:00Z");
  }
  const env = {
    APP_ORIGIN:origin,ORCID_MODE:"sandbox",ZENODO_MODE:"sandbox",ZENODO_TOKEN:"test-only",
    ORCID_CLIENT_ID:"test-client",ORCID_CLIENT_SECRET:"test-secret",
    SESSION_SECRET:"session test value with at least 32 characters",
    REVIEWER_ID_SECRET:"reviewer test value with at least 32 characters",
    DB:{
      prepare(query) {
        const statement = sqlite.prepare(query);
        return {bind(...args) {
          return {
            first:async()=>statement.get(...args)??null,
            all:async()=>({results:statement.all(...args)}),
            run:async()=>({meta:statement.run(...args)}),
            execute:()=>statement.run(...args),
          };
        }};
      },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          const result = statements.map((s)=>s.execute());
          sqlite.exec("COMMIT");
          return result;
        } catch (e) { sqlite.exec("ROLLBACK"); throw e; }
      },
    },
  };
  return {env,sqlite,bundle};
}

const orcids = { one:"0000-0002-1825-0097", two:"0000-0001-5109-3700" };

function request(env, path, cookie, fields, from = origin) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (fields) headers.Origin = from;
  return worker.fetch(new Request(origin+path,{
    method:fields ? "POST" : "GET", headers,
    body:fields ? new URLSearchParams(fields) : undefined,
  }),env);
}

function responseCookie(response, prefix) {
  const header = response.headers.getSetCookie().find((item)=>item.startsWith(prefix));
  assert.ok(header);
  assert.match(header,/Secure; HttpOnly; SameSite=Lax/);
  return header.split(";")[0];
}

async function signIn(env, bundle, code) {
  const start = await request(env,"/orcid/start?bundle="+bundle);
  assert.equal(start.status,303);
  const target = new URL(start.headers.get("Location"));
  assert.equal(target.origin,"https://sandbox.orcid.org");
  assert.equal(target.searchParams.get("scope"),"/authenticate");
  const flow = responseCookie(start,"__Host-osinq-bundles-flow=");
  const callback = await request(env,"/orcid/callback?state="+target.searchParams.get("state")+"&code="+code,flow);
  assert.equal(callback.status,303);
  return responseCookie(callback,"__Host-osinq-bundles-session=");
}

function matchedFields(bundle) {
  return {
    intent:"preview",scope:"full_rerun",outcome:"matched",observed_assertion:"pass",prior:"no",independence:"yes",
    license:"CC-BY-4.0",limitation:"same_observations",
    ...Object.fromEntries(bundle.manifest.outcomes.flatMap(({key,value,n})=>[["value_"+key,value],["n_"+key,n]])),
  };
}

async function preview(env, route, cookie, fields) {
  const response = await request(env,route,cookie,fields);
  const html = await response.text();
  assert.equal(response.status,200,html);
  assert.match(html,/Public preview/);
  return html.match(/name="preview" value="([^"]+)"/)[1];
}

test("Two reviewers publish separate assessments for a frozen version and Zenodo retries reuse a deposition",async(t)=>{
  const {env,sqlite,bundle} = fixture();
  t.after(()=>sqlite.close());
  let deposits = 0;
  let uploads = 0;
  let posts = 0;
  const metadata = new Map();
  const published = new Set();
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if (url === "https://sandbox.orcid.org/oauth/token") {
      const code=options.body.get("code");
      return Response.json({orcid:orcids[code],access_token:"private-orcid-token"});
    }
    const pathname=new URL(url).pathname;
    assert.equal(new URL(url).origin,"https://sandbox.zenodo.org");
    assert.equal(options.headers.Authorization,"Bearer test-only");
    if (pathname === "/api/deposit/depositions" && options.method === "POST") {
      const body = JSON.parse(options.body).metadata;
      assert.deepEqual(body.creators,[{name:"OSINQ Network prototype"}]);
      assert.match(body.description,/test-only|Test-only/);
      assert.doesNotMatch(options.body,/assessments\/|Independent reviewer B|0000-000[12]-/);
      const id=++deposits;
      return Response.json({id,links:{bucket:"https://sandbox.zenodo.org/api/files/bucket-"+id}});
    }
    if (pathname.startsWith("/api/files/")) {
      uploads++;
      const payload=JSON.parse(options.body);
      assert.equal(payload.paper_doi,pilot.paper.doi);
      assert.match(payload.bundle_record_url,/records\/123$/);
      assert.equal(payload.test_submission,true);
      assert.doesNotMatch(options.body,/reviewer_id|public_credit|assessment_id|assessment_url|private-orcid-token|private bench note|0000-000[12]-/);
      return Response.json({key:"assessment.json"});
    }
    const id=Number(pathname.split("/")[4]);
    if (options.method === "PUT") {
      metadata.set(id,JSON.parse(options.body).metadata);
      return Response.json({id});
    }
    if (pathname.endsWith("/actions/publish")) {
      posts++;
      published.add(id);
      // A published first record loses its response. A retry must fetch that record again.
      if (id === 1) return new Response(null,{status:503});
    }
    return Response.json({ id, submitted:published.has(id), record_id:900+id,
      links:{bucket:"https://sandbox.zenodo.org/api/files/bucket-"+id}});
  });

  const catalog=await request(env,"/?q=https%3A%2F%2Fdoi.org%2F10.32614%2FRJ-2022-020");
  assert.equal(catalog.status,200);
  const catalogText=await catalog.text();
  assert.match(catalogText,/Observation counts by species/);
  assert.equal(catalogText.match(/class="paper-group"/g)?.length,1);
  assert.match(await (await request(env,"/bundles/"+bundle.id)).text(),/Download from Zenodo/);

  const route="/bundles/"+bundle.id+"/review";
  const first=await signIn(env,bundle.id,"one");
  const second=await signIn(env,bundle.id,"two");
  assert.equal((await request(env,route,first,matchedFields(bundle),"https://another.example")).status,403);
  const mismatch={...matchedFields(bundle),value_slope_pooled:"0.1"};
  assert.equal((await request(env,route,first,mismatch)).status,422);
  const [firstPreview,secondPreview]=await Promise.all([
    preview(env,route,first,{...matchedFields(bundle),private_note:"my private bench note"}),
    preview(env,route,second,{...matchedFields(bundle),outcome:"blocked",limitation:"compute_unavailable",credit:"Independent reviewer B"}),
  ]);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM assessments WHERE published_at IS NULL").get().n,2);
  assert.equal((await request(env,route,second,{intent:"publish",preview:firstPreview})).status,409);
  assert.equal((await request(env,route,first,{intent:"publish",preview:firstPreview,sandbox_archive:"yes"})).status,422);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM assessment_archives").get().n,0);
  assert.doesNotMatch(sqlite.prepare("SELECT group_concat(draft_json) AS data FROM assessments").get().data,/private bench note|Independent reviewer B/);
  const publishedA=await request(env,route,first,{intent:"publish",preview:firstPreview,test_publish:"yes",sandbox_archive:"yes"});
  const publishedB=await request(env,route,second,{intent:"publish",preview:secondPreview,test_publish:"yes",sandbox_archive:"yes"});
  assert.equal(publishedA.status,303);
  assert.equal(publishedB.status,303);
  assert.notEqual(publishedA.headers.get("Location"),publishedB.headers.get("Location"));
  assert.equal((await request(env,route,first,{intent:"publish",preview:firstPreview})).headers.get("Location"),
    publishedA.headers.get("Location"));
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM assessment_archives").get().n,2);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM assessments WHERE draft_json IS NOT NULL").get().n,0);
  assert.doesNotMatch(sqlite.prepare("SELECT id FROM reviewers").all().map(({id})=>id).join(","),/0000-/);

  const now=Date.now();
  await Promise.all([archivePending(env,now),archivePending(env,now)]);
  assert.equal(deposits,1);
  assert.equal(sqlite.prepare("SELECT state FROM assessment_archives WHERE draft_id=1").get().state,"retry_pending");
  await archivePending(env,now+310000);
  await archivePending(env,now+610000);
  assert.equal(deposits,2);
  assert.equal(uploads,2);
  assert.equal(posts,2);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM assessment_archives WHERE state='archived'").get().n,2);
  for (const item of metadata.values()) assert.equal(item.related_identifiers[0].relation,"reviews");

  const publicBundle=await (await request(env,"/bundles/"+bundle.id)).text();
  assert.match(publicBundle,/Matched · Full rerun/);
  assert.match(publicBundle,/Blocked · Full rerun/);
  assert.match(publicBundle,/Start or continue test review/);
  const json=await (await request(env,publishedA.headers.get("Location")+".json")).text();
  assert.doesNotMatch(json,/reviewer_id|draft_json|private-orcid-token|0000-000[12]-/);
  const data=JSON.parse(json);
  assert.equal(data.bundle_sha256,bundle.archive_sha256);
  assert.equal(data.archive.state,"archived");
  assert.match(data.archive.url,/sandbox\.zenodo\.org\/records\/90[12]/);
  assert.equal(data.archive.doi,null);
  assert.equal(data.test_submission,true);

  // A reported test becomes unavailable from both public routes and the listing.
  sqlite.prepare("UPDATE assessments SET withdrawn_at=? WHERE id=?").run(new Date().toISOString(),data.assessment_id);
  assert.equal((await request(env,publishedA.headers.get("Location"))).status,404);
  assert.equal((await request(env,publishedA.headers.get("Location")+".json")).status,404);
  assert.doesNotMatch(await (await request(env,"/bundles/"+bundle.id)).text(),/Matched · Full rerun/);
});

test("Prepared evidence appears in the catalog before its review opens",async(t)=>{
  const {env,sqlite,bundle} = fixture();
  t.after(()=>sqlite.close());
  sqlite.prepare("UPDATE bundles SET state='prepared',file_url=NULL,record_url=NULL WHERE id=?").run(bundle.id);
  const response=await request(env,"/bundles/"+bundle.id);
  assert.match(await response.text(),/evidence deposit is being prepared/);
  assert.equal((await request(env,"/bundles/"+bundle.id+"/review")).status,409);
});


test("Test publication without Sandbox opt-in creates no archive, and production records are read-only",async(t)=>{
  const {env,sqlite,bundle} = fixture();
  t.after(()=>sqlite.close());
  t.mock.method(globalThis,"fetch",async(url)=>{
    assert.equal(url,"https://sandbox.orcid.org/oauth/token");
    return Response.json({orcid:orcids.one,access_token:"private-orcid-token"});
  });
  const route="/bundles/"+bundle.id+"/review";
  const cookie=await signIn(env,bundle.id,"one");
  const token=await preview(env,route,cookie,matchedFields(bundle));
  sqlite.prepare("UPDATE bundles SET version_doi=? WHERE id=?").run("10.5281/zenodo.123",bundle.id);
  assert.equal((await request(env,route,cookie,{intent:"publish",preview:token,test_publish:"yes"})).status,409);
  assert.equal((await request(env,"/orcid/start?bundle="+bundle.id)).status,404);
  sqlite.prepare("UPDATE bundles SET version_doi=NULL WHERE id=?").run(bundle.id);

  env.ZENODO_MODE="production";
  const rejected=await request(env,route,cookie,{intent:"publish",preview:token,test_publish:"yes",sandbox_archive:"yes"});
  assert.equal(rejected.status,422);
  const published=await request(env,route,cookie,{intent:"publish",preview:token,test_publish:"yes"});
  assert.equal(published.status,303);
  const contents=await (await request(env,published.headers.get("Location")+".json")).json();
  assert.equal(contents.sandbox_archive_requested,false);
  assert.equal(contents.archive.state,null);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM assessment_archives").get().n,0);
});

test("The privacy notice distinguishes cookies and daily retention leaves current work alone",async(t)=>{
  const {env,sqlite,bundle}=fixture();
  t.after(()=>sqlite.close());
  const privacy=await (await request(env,"/privacy")).text();
  assert.match(privacy,/Daniel Voigt Godoy/);
  assert.match(privacy,/10 minutes/);
  assert.match(privacy,/60 minutes/);
  assert.match(privacy,/Zenodo Sandbox/);
  assert.match(privacy,/privacy contact form/);
  const now=Date.now();
  const old=new Date(now - 31*86400000).toISOString();
  const recent=new Date(now - 2*86400000).toISOString();
  const account=sqlite.prepare("INSERT INTO reviewers (id,created_at,last_signed_in_at) VALUES (?,?,?)");
  const draft=sqlite.prepare("INSERT INTO assessments (id,reviewer_id,bundle_id,public_credit,draft_updated_at) VALUES (?,?,?,?,?)");
  account.run("old",old,old);
  account.run("current",old,recent);
  draft.run("old-draft","old",bundle.id,"Reviewer 1",old);
  draft.run("recent-draft","current",bundle.id,"Reviewer 2",recent);
  await pruneDrafts(env,now);
  assert.deepEqual(sqlite.prepare("SELECT id FROM reviewers").all().map(row=>row.id),["current"]);
  assert.deepEqual(sqlite.prepare("SELECT id FROM assessments").all().map(row=>row.id),["recent-draft"]);
});
