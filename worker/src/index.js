import { cookie, readSession, seal } from "./session.js";
import { account, contact, directory, layout, statementVersion, topics } from "./views.js";

const flowCookie = "__Host-osinq-flow";
const accountCookie = "__Host-osinq-account";
const flowLifetime = 600;
const accountLifetime = 900;
const pageSize = 50;
const maxFormBytes = 48 * 1024;
const contactAction = "osinq-contact";
const orcidPattern = /^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$/;
const controlCharacters = /[\u0000-\u001f\u007f]/;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function responseHeaders() {
  const challenge = "https://challenges.cloudflare.com";
  return new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, noarchive",
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; " +
      "style-src 'self'; img-src 'self'; font-src 'self'; script-src " + challenge +
      "; frame-src " + challenge + "; connect-src " + challenge
  });
}

function page(env, title, body, status = 200, cookies = []) {
  const headers = responseHeaders();
  headers.set("Content-Type", "text/html; charset=utf-8");
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(layout(env.SITE_ORIGIN, title, body), { status, headers });
}

function redirect(location, cookies = []) {
  const headers = responseHeaders();
  headers.set("Location", location);
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

function problem(env, status, message, cookies = []) {
  return page(env, "OSINQ Support", `<h1>OSINQ Support</h1><p>${message}</p><p><a href="/">Return to the supporter list</a></p>`, status, cookies);
}

async function parseForm(request) {
  const type = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded" || !request.body) {
    throw new RequestError(415, "This page accepts browser form submissions.");
  }

  const buffer = new Uint8Array(maxFormBytes);
  const reader = request.body.getReader();
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > maxFormBytes) {
        await reader.cancel();
        throw new RequestError(413, "The form submission is too large.");
      }
      buffer.set(value, length);
      length += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return new URLSearchParams(new TextDecoder().decode(buffer.subarray(0, length)));
}

function orcidOrigin(env) {
  return env.ORCID_ENVIRONMENT === "sandbox" ? "https://sandbox.orcid.org" : "https://orcid.org";
}

function orcidConfigured(env) {
  return Boolean(env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET && env.SUPPORT_SESSION_SECRET?.length >= 32);
}

function callbackUrl(env) {
  return new URL("/orcid/callback", env.SUPPORT_ORIGIN).href;
}

async function startSignIn(env) {
  if (!orcidConfigured(env)) return problem(env, 503, "ORCID sign-in is currently unavailable.");

  const state = crypto.randomUUID();
  const url = new URL("/oauth/authorize", orcidOrigin(env));
  url.search = new URLSearchParams({
    client_id: env.ORCID_CLIENT_ID,
    response_type: "code",
    scope: "/authenticate",
    redirect_uri: callbackUrl(env),
    state
  });
  const flow = await seal(env.SUPPORT_SESSION_SECRET, "flow", { state }, flowLifetime);
  return redirect(url.href, [cookie(flowCookie, flow, flowLifetime), cookie(accountCookie, "", 0)]);
}

async function completeSignIn(request, env, url) {
  const clearFlow = cookie(flowCookie, "", 0);
  const flow = await readSession(request, env.SUPPORT_SESSION_SECRET, flowCookie, "flow");
  if (!flow || url.searchParams.get("state") !== flow.state) {
    return problem(env, 400, "The ORCID sign-in link has expired or is invalid. Start again from the supporter list.", [clearFlow]);
  }

  if (url.searchParams.get("error") === "access_denied") return redirect("/?status=cancelled", [clearFlow]);
  const code = url.searchParams.get("code");
  if (!code || code.length > 1024) return problem(env, 400, "ORCID sign-in did not finish. Please try again.", [clearFlow]);

  let identity;
  try {
    const result = await fetch(orcidOrigin(env) + "/oauth/token", {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id: env.ORCID_CLIENT_ID,
        client_secret: env.ORCID_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: callbackUrl(env)
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10000)
    });
    if (result.ok) identity = await result.json();
  } catch {
    return problem(env, 502, "ORCID sign-in did not finish. Please try again.", [clearFlow]);
  }
  if (typeof identity?.orcid !== "string" || !orcidPattern.test(identity.orcid)) {
    return problem(env, 502, "OSINQ could not confirm your ORCID iD. Please try again.", [clearFlow]);
  }

  const proposedName = typeof identity.name === "string" ? identity.name.trim() : "";
  const fullName = proposedName.length <= 160 && !controlCharacters.test(proposedName) ? proposedName : "";
  const session = await seal(env.SUPPORT_SESSION_SECRET, "account", { orcid: identity.orcid, fullName }, accountLifetime);
  return redirect("/account", [clearFlow, cookie(accountCookie, session, accountLifetime)]);
}

function getAccount(request, env) {
  return readSession(request, env.SUPPORT_SESSION_SECRET, accountCookie, "account");
}

function supporterEntry(env, orcid) {
  return env.DB.prepare("SELECT full_name, institution FROM supporters WHERE orcid = ?").bind(orcid).first();
}

async function listSupporters(env, url) {
  const requested = Number(url.searchParams.get("page") ?? 1);
  const current = Number.isSafeInteger(requested) && requested > 0 && requested <= 100000 ? requested : 1;
  const { results } = await env.DB.prepare(
    "SELECT orcid, full_name, institution FROM supporters ORDER BY full_name COLLATE NOCASE, orcid LIMIT ? OFFSET ?"
  ).bind(pageSize + 1, (current - 1) * pageSize).all();
  return page(env, "Show support for OSINQ", directory(results.slice(0, pageSize), current, results.length > pageSize && current < 100000, url.searchParams.get("status")));
}

async function updateSupport(request, env, session) {
  const form = await parseForm(request);
  const fields = {
    fullName: form.get("full_name")?.trim() ?? "",
    institution: form.get("institution")?.trim() ?? ""
  };
  if (!fields.fullName || fields.fullName.length > 160 || fields.institution.length > 200 ||
      controlCharacters.test(fields.fullName) || controlCharacters.test(fields.institution) || form.get("publish") !== "yes" ||
      form.get("statement_version") !== statementVersion) {
    const entry = await supporterEntry(env, session.orcid);
    return page(env, "Manage your public support", account(session, entry, env.SITE_ORIGIN,
      "Enter a full name of up to 160 characters, limit the optional institution to 200 characters, and confirm the current public listing statement.", fields), 422);
  }

  await env.DB.prepare(
    "INSERT INTO supporters (orcid, full_name, institution, statement_version, confirmed_at) VALUES (?, ?, ?, ?, ?) " +
    "ON CONFLICT(orcid) DO UPDATE SET full_name = excluded.full_name, institution = excluded.institution, " +
    "statement_version = excluded.statement_version, confirmed_at = excluded.confirmed_at"
  ).bind(session.orcid, fields.fullName, fields.institution || null, statementVersion, new Date().toISOString()).run();
  return redirect("/?status=signed", [cookie(accountCookie, "", 0)]);
}

async function withdrawSupport(request, env, session) {
  const form = await parseForm(request);
  if (form.get("withdraw") !== "yes") {
    return problem(env, 422, "Confirm that you want to remove your public entry.");
  }
  await env.DB.prepare("DELETE FROM supporters WHERE orcid = ?").bind(session.orcid).run();
  return redirect("/?status=withdrawn", [cookie(accountCookie, "", 0)]);
}

function contactConfigured(env) {
  return Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY && env.EMAIL &&
    env.CONTACT_FROM && env.CONTACT_TO);
}

function contactPage(env, fields = {}, message = "", status = 200) {
  if (!contactConfigured(env)) return problem(env, 503, "The contact form is currently unavailable.");
  return page(env, "Contact OSINQ", contact(env.SITE_ORIGIN, env.TURNSTILE_SITE_KEY, fields, message), status);
}

async function verifyContactChallenge(env, token, hostname) {
  if (!token || token.length > 2048) return false;
  const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
    signal: AbortSignal.timeout(10000)
  });
  if (!result.ok) return false;
  const verification = await result.json();
  return verification.success === true && verification.hostname === hostname && verification.action === contactAction;
}

async function sendContact(request, env, hostname) {
  if (!contactConfigured(env)) return contactPage(env);

  const form = await parseForm(request);
  const topic = form.get("topic");
  const email = form.get("email")?.trim() ?? "";
  const message = form.get("message")?.trim() ?? "";
  const fields = { topic, email, message };
  if (!topics.has(topic) || email.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email) ||
      controlCharacters.test(email) || !message || message.length > 3000) {
    return contactPage(env, fields, "Select a topic, enter a valid reply email address, and include a message of up to 3,000 characters.", 422);
  }

  let verified;
  try {
    verified = await verifyContactChallenge(env, form.get("cf-turnstile-response"), hostname);
  } catch {
    return contactPage(env, fields, "The spam check is temporarily unavailable. Please try again.", 502);
  }
  if (!verified) return contactPage(env, fields, "Complete the spam check and submit the form again.", 422);

  const topicLabel = topics.get(topic);
  try {
    await env.EMAIL.send({
      from: env.CONTACT_FROM,
      to: env.CONTACT_TO,
      replyTo: email,
      subject: "OSINQ: " + topicLabel,
      text: `Topic: ${topicLabel}\nReply address: ${email}\n\n${message}`
    });
  } catch {
    return contactPage(env, fields, "Email delivery could not be confirmed. Please try again.", 502);
  }
  return redirect("/contact/sent");
}

async function route(request, env) {
  const url = new URL(request.url);
  const origin = new URL(env.SUPPORT_ORIGIN).origin;
  if (url.origin !== origin) return problem(env, 421, "This address is unavailable.");
  if (request.method === "POST" && request.headers.get("Origin") !== origin) {
    return problem(env, 403, "Submit the form from the OSINQ support site.");
  }

  switch (request.method + " " + url.pathname) {
    case "GET /":
      return listSupporters(env, url);
    case "GET /orcid/start":
      return startSignIn(env);
    case "GET /orcid/callback":
      return completeSignIn(request, env, url);
    case "GET /contact":
      return contactPage(env, { topic: url.searchParams.get("topic") });
    case "GET /contact/sent":
      return page(env, "Message sent", '<h1>Message sent</h1><p>Your message was submitted to OSINQ.</p><p><a href="/">Return to the supporter list</a></p>');
    case "POST /contact":
      return sendContact(request, env, url.hostname);
    case "POST /sign-out":
      return redirect("/", [cookie(accountCookie, "", 0)]);
    case "GET /account":
    case "POST /support":
    case "POST /withdraw": {
      const session = await getAccount(request, env);
      if (!session) return problem(env, 401, "Please sign in again with ORCID to manage your public entry.");
      if (url.pathname === "/support") return updateSupport(request, env, session);
      if (url.pathname === "/withdraw") return withdrawSupport(request, env, session);
      const entry = await supporterEntry(env, session.orcid);
      return page(env, "Manage your public support", account(session, entry, env.SITE_ORIGIN));
    }
    default:
      return problem(env, 404, "This page could not be found.");
  }
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof RequestError) return problem(env, error.status, error.message);
      return problem(env, 503, "This service is temporarily unavailable. Please try again.");
    }
  }
};
