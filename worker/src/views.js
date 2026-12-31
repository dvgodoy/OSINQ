export const statementVersion = "2";
const statement = "I support the proposed Open Scientific Inquiry Network (OSINQ).";

export function escape(value = "") {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
  });
}

function orcidUrl(orcid) {
  return "https://orcid.org/" + encodeURIComponent(orcid);
}

export function layout(site, title, body) {
  const origin = escape(site);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f6f5ee">
  <title>${escape(title)} | OSINQ Network</title>
  <link rel="icon" href="/mark.png" type="image/png">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="header">
    <div class="shell header-inner">
      <a class="brand" href="${origin}/" aria-label="OSINQ Network home">
        <img src="/mark.png" width="35" height="35" alt="">
        <span>OSINQ <small>Network</small></span>
      </a>
      <nav aria-label="Main navigation">
        <a href="/">Supporters</a>
        <a href="/contact">Contact</a>
      </nav>
    </div>
  </header>
  <main class="shell main" id="main">${body}</main>
  <footer class="shell footer">
    <a href="${origin}/privacy.html">Privacy policy</a>
    <a href="${origin}/data-policy.html">Data policy</a>
    <a href="${origin}/disclaimer.html">Disclaimer</a>
    <a href="${origin}/#whitepaper">Whitepaper</a>
  </footer>
</body>
</html>`;
}

const messages = new Map([
  ["signed", "Your support is now listed."],
  ["withdrawn", "Your entry was removed from the public list."],
  ["cancelled", "ORCID sign-in was cancelled."]
]);

export function directory(supporters, page, hasNext, status) {
  const message = messages.get(status);
  const rows = supporters.map(({ full_name, orcid, institution }) => `
    <li>
      <strong>${escape(full_name)}</strong>
      ${institution ? '<span>' + escape(institution) + '</span>' : ""}
      <a href="${orcidUrl(orcid)}" aria-label="ORCID profile for ${escape(full_name)}"><img class="orcid-icon" src="/orcid-id.png" width="16" height="16" alt="">${escape(orcid)}</a>
    </li>`).join("");
  const firstOrPrevious = page === 2 ? "/" : "/?page=" + (page - 1);
  return `
  <section class="intro">
    <h1>Show support for OSINQ</h1>
    <p>Signing up with ORCID lets you add your full name, ORCID iD, and institution if you choose to provide one to the public list below. Review how your entry will look before publishing it.</p>
    <p>OSINQ is a proposal with a test-only proof of concept. Signing is a voluntary public expression of support for the proposal and carries no commitment.</p>
    ${message ? '<p class="notice" role="status">' + message + '</p>' : ""}
    <a class="button orcid" href="/orcid/start"><img class="orcid-icon" src="/orcid-id.png" width="16" height="16" alt="">Sign in with ORCID</a>
    <p class="fine">Already on the list? Use the same ORCID iD to update or withdraw your entry. You can also <a href="/contact?topic=removal">request removal</a>.</p>
  </section>
  <section class="directory" id="supporters" aria-labelledby="supporters-title">
    <h2 id="supporters-title">Public supporters</h2>
    ${rows ? '<ul class="supporters" role="list">' + rows + '</ul>' : '<p>' + (page === 1 ? 'No supporters are listed yet.' : 'There are no entries on this page.') + '</p>'}
    ${page > 1 || hasNext ? '<nav class="pagination" aria-label="Supporter pages">' +
      (page > 1 ? '<a href="' + firstOrPrevious + '#supporters">Previous page</a>' : '') +
      (hasNext ? '<a href="/?page=' + (page + 1) + '#supporters">Next page</a>' : '') + '</nav>' : ''}
  </section>`;
}

export function account(session, entry, site, error = "", fields = {}) {
  const fullName = escape(fields.fullName ?? entry?.full_name ?? session.fullName);
  const institution = escape(fields.institution ?? entry?.institution);
  return `
  <h1>${entry ? "Manage your public support" : "Confirm your public support"}</h1>
  <p>This is an optional public expression of support for the OSINQ proposal.</p>
  ${error ? '<p class="notice error" role="alert">' + escape(error) + '</p>' : ""}
  <form class="card form" action="/support" method="post">
    <p>Authenticated ORCID iD <a href="${orcidUrl(session.orcid)}">${escape(session.orcid)}</a></p>
    <label for="full-name">Full name</label>
    <input id="full-name" name="full_name" value="${fullName}" autocomplete="name" maxlength="160" required>
    <label for="institution">Institution <span class="fine">(optional)</span></label>
    <input id="institution" name="institution" value="${institution}" autocomplete="organization" maxlength="200">
    <blockquote>${statement}</blockquote>
    <input type="hidden" name="statement_version" value="${statementVersion}">
    <label class="checkbox"><input type="checkbox" name="publish" value="yes" required>
      <span>I consent to listing my name, ORCID iD, and optional institution publicly alongside my support for this proposal.</span>
    </label>
    <p class="fine">The <a href="${escape(site)}/privacy.html">privacy policy</a> explains how to withdraw. Other people can see and copy a public entry.</p>
    <button class="button primary" type="submit">${entry ? "Update my public entry" : "Publish my support"}</button>
  </form>
  ${entry ? `<form class="card form" action="/withdraw" method="post">
    <h2>Withdraw your support</h2>
    <p>Your entry will be removed from the public list.</p>
    <label class="checkbox"><input type="checkbox" name="withdraw" value="yes" required>
      <span>Remove my entry from the public list.</span>
    </label>
    <button class="button" type="submit">Withdraw my support</button>
  </form>` : ""}
  <form class="cancel" action="/sign-out" method="post"><button class="button" type="submit">Sign out</button></form>`;
}

export const topics = new Map([
  ["inquiry", "General inquiry"],
  ["removal", "Request removal from the supporter list"],
  ["privacy", "Privacy or data request"],
  ["assessment", "Report or correct a test assessment"]
]);

export function contact(site, siteKey, fields = {}, error = "") {
  const options = Array.from(topics, ([value, label]) => `<option value="${value}"${fields.topic === value ? " selected" : ""}>${label}</option>`).join("");
  return `
  <h1>Contact OSINQ</h1>
  <p>Send an inquiry, report a test assessment, or make a privacy request. To remove your supporter entry, you can also <a href="/orcid/start">withdraw directly</a>.</p>
  ${error ? '<p class="notice error" role="alert">' + escape(error) + '</p>' : ""}
  <form class="card form" action="/contact" method="post">
    <label for="topic">Topic</label>
    <select id="topic" name="topic">${options}</select>
    <label for="email">Email address for a reply</label>
    <input id="email" type="email" name="email" value="${escape(fields.email)}" autocomplete="email" maxlength="254" required>
    <label for="message">Message</label>
    <textarea id="message" name="message" rows="6" maxlength="3000" required>${escape(fields.message)}</textarea>
    <p class="fine">For a supporter request, include the ORCID iD shown in the list. For an assessment request, include the public report URL and describe the issue. Leave passwords and other sensitive details out of the message. See the <a href="${escape(site)}/privacy.html">privacy policy</a>.</p>
    <div class="cf-turnstile" data-sitekey="${escape(siteKey)}" data-action="osinq-contact" data-size="compact"></div>
    <noscript><p>JavaScript is required to complete the contact form’s spam check.</p></noscript>
    <button class="button primary" type="submit">Send message</button>
  </form>
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`;
}
