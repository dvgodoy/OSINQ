import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import worker from "../src/index.js";

const origin = "https://support.osinq.org";
const orcid = "0000-0002-1825-0097";
const schema = readFileSync(new URL("../migrations/0001_supporters.sql", import.meta.url), "utf8");

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema);
  t.after(() => sqlite.close());

  const sent = [];
  const env = {
    SUPPORT_ORIGIN: origin,
    SITE_ORIGIN: "https://osinq.org",
    ORCID_ENVIRONMENT: "production",
    ORCID_CLIENT_ID: "test-client",
    ORCID_CLIENT_SECRET: "test-secret",
    SUPPORT_SESSION_SECRET: "a fake secret for isolated runtime tests only",
    TURNSTILE_SITE_KEY: "test-site-key",
    TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    CONTACT_FROM: "contact-form@osinq.org",
    CONTACT_TO: "operator@example.org",
    EMAIL: { send: async (message) => { sent.push(message); } },
    DB: {
      prepare(query) {
        const statement = sqlite.prepare(query);
        return {
          bind(...args) {
            return {
              first: async () => statement.get(...args) ?? null,
              all: async () => ({ results: statement.all(...args) }),
              run: async () => statement.run(...args)
            };
          }
        };
      }
    }
  };

  function request(path, { session, data, from = origin } = {}) {
    const headers = new Headers();
    if (session) headers.set("Cookie", session);
    if (data) headers.set("Origin", from);
    const body = data instanceof URLSearchParams ? data : data ? new URLSearchParams(data) : undefined;
    return worker.fetch(new Request(origin + path, { method: data ? "POST" : "GET", headers, body }), env);
  }

  return { env, request, sent, sqlite };
}

function getCookie(response, name) {
  const found = response.headers.getSetCookie().find((entry) => entry.startsWith(name + "="));
  assert.ok(found);
  assert.match(found, /Secure; HttpOnly; SameSite=Lax/);
  return found.split(";", 1)[0];
}

async function start(request) {
  const response = await request("/orcid/start");
  assert.equal(response.status, 303);
  const target = new URL(response.headers.get("Location"));
  assert.equal(target.origin, "https://orcid.org");
  assert.equal(target.searchParams.get("scope"), "/authenticate");
  assert.equal(target.searchParams.get("redirect_uri"), origin + "/orcid/callback");
  return {
    session: getCookie(response, "__Host-osinq-flow"),
    state: target.searchParams.get("state")
  };
}

test("Public support requires a valid ORCID session and explicit consent, and can be updated or withdrawn", async (t) => {
  const { request, sqlite } = fixture(t);
  const tokenExchange = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://orcid.org/oauth/token");
    assert.equal(options.body.get("code"), "example");
    assert.equal(options.body.get("client_secret"), "test-secret");
    return Response.json({ orcid, name: "Dániel Example", access_token: "unused-access-token" });
  });

  const initial = await request("/");
  assert.match(await initial.text(), /No supporters are listed yet/);
  assert.equal(initial.headers.get("Cache-Control"), "no-store");
  assert.equal(initial.headers.get("X-Robots-Tag"), "noindex, noarchive");

  const flow = await start(request);
  const invalid = await request("/orcid/callback?state=wrong&code=example", flow);
  assert.equal(invalid.status, 400);
  assert.equal(tokenExchange.mock.callCount(), 0);

  const callback = await request("/orcid/callback?state=" + flow.state + "&code=example", flow);
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("Location"), "/account");
  assert.equal(tokenExchange.mock.callCount(), 1);
  assert.doesNotMatch(callback.headers.getSetCookie().join(" "), /unused-access-token/);
  const session = getCookie(callback, "__Host-osinq-account");
  const account = await request("/account", { session });
  assert.match(await account.text(), /Dániel Example/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM supporters").get().count, 0);

  assert.equal((await request("/support", { data: { full_name: "Dániel", publish: "yes" } })).status, 401);
  assert.equal((await request("/support", { session: session + "x", data: { full_name: "Dániel", publish: "yes" } })).status, 401);
  assert.equal((await request("/support", { session, data: { full_name: "Dániel", publish: "yes" }, from: "https://other.example" })).status, 403);
  assert.equal((await request("/support", { session, data: { full_name: "Dániel" } })).status, 422);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM supporters").get().count, 0);

  const stale = await request("/support", {session, data:{full_name:"Dániel Example", publish:"yes",statement_version:"1"}});
  assert.equal(stale.status,422);
  const saved = await request("/support", { session, data: { full_name: "Dániel Example", institution: "<Example lab>", publish: "yes", statement_version: "2", orcid: "fake" } });
  assert.equal(saved.headers.get("Location"), "/?status=signed");
  const publicHtml = await (await request("/")).text();
  assert.match(publicHtml, /Dániel Example/);
  assert.match(publicHtml, /&lt;Example lab&gt;/);
  assert.match(publicHtml, new RegExp(orcid));
  assert.doesNotMatch(publicHtml, /statement_version|confirmed_at|unused-access-token/);
  assert.equal(sqlite.prepare("SELECT statement_version FROM supporters WHERE orcid = ?").get(orcid).statement_version, "2");

  const manageFlow = await start(request);
  const manageCallback = await request("/orcid/callback?state=" + manageFlow.state + "&code=example", manageFlow);
  const manage = getCookie(manageCallback, "__Host-osinq-account");
  assert.match(await (await request("/account", { session: manage })).text(), /Withdraw your support/);
  await request("/support", { session: manage, data: { full_name: "Dániel Updated", publish: "yes", statement_version: "2" } });
  const updated = sqlite.prepare("SELECT full_name, institution FROM supporters").all();
  assert.equal(updated.length, 1);
  assert.equal(updated[0].full_name, "Dániel Updated");
  assert.equal(updated[0].institution, null);

  assert.equal((await request("/withdraw", { session: manage, data: {} })).status, 422);
  const withdrawn = await request("/withdraw", { session: manage, data: { withdraw: "yes" } });
  assert.equal(withdrawn.headers.get("Location"), "/?status=withdrawn");
  assert.match(await (await request("/")).text(), /No supporters are listed yet/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM supporters").get().count, 0);
});

test("The contact form delivers to the configured inbox only after Turnstile verification", async (t) => {
  const { env, request, sent } = fixture(t);
  const removalForm = await request("/contact?topic=removal");
  assert.match(await removalForm.text(), /value="removal" selected/);

  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.equal(options.body.get("secret"), "test-turnstile-secret");
    const token = options.body.get("response");
    return Response.json({
      success: true,
      hostname: token === "bad-host" ? "example.org" : "support.osinq.org",
      action: token === "bad-action" ? "other" : "osinq-contact"
    });
  });
  const data = { topic: "removal", email: "signer@example.org", message: "Please remove my entry.", to: "other@example.org" };
  assert.equal((await request("/contact", { data })).status, 422);
  for (const token of ["bad-host", "bad-action"]) {
    assert.equal((await request("/contact", { data: { ...data, "cf-turnstile-response": token } })).status, 422);
  }
  assert.equal((await request("/contact", { data: { ...data, email: "person@example.org\r\nBcc: other@example.org", "cf-turnstile-response": "ok" } })).status, 422);
  assert.equal((await request("/contact", { data: { ...data, message: "x".repeat(50000), "cf-turnstile-response": "ok" } })).status, 413);
  assert.equal(sent.length, 0);
  const response = await request("/contact", { data: { ...data, "cf-turnstile-response": "ok" } });
  assert.equal(response.headers.get("Location"), "/contact/sent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, env.CONTACT_FROM);
  assert.equal(sent[0].to, env.CONTACT_TO);
  assert.equal(sent[0].replyTo, data.email);
  assert.match(sent[0].subject, /Request removal/);
  assert.match(sent[0].text, /Please remove my entry/);

  env.EMAIL.send = async () => { throw new Error("Email provider unavailable"); };
  const failed = await request("/contact", { data: { ...data, "cf-turnstile-response": "retry" } });
  assert.equal(failed.status, 502);
  assert.match(await failed.text(), /Email delivery could not be confirmed/);
});

test("The directory paginates without exposing confirmation metadata", async (t) => {
  const { sqlite, request } = fixture(t);
  const insert = sqlite.prepare("INSERT INTO supporters VALUES (?, ?, ?, ?, ?)");
  for (let i = 1; i <= 51; i++) {
    const n = String(i).padStart(4, "0");
    insert.run("0000-0000-0000-" + n, "Supporter " + n, null, "internal-version", "internal-time");
  }
  const first = await (await request("/")).text();
  assert.match(first, /Supporter 0050/);
  assert.doesNotMatch(first, /Supporter 0051|internal-version|internal-time/);
  assert.match(first, /Next page/);
  const second = await (await request("/?page=2")).text();
  assert.match(second, /Supporter 0051/);
  assert.doesNotMatch(second, /Supporter 0050|Next page/);
  assert.match(second, /Previous page/);
});
