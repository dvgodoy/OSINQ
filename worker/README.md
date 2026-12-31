# OSINQ Support Worker

The Worker serves the public supporter directory and contact form at
[support.osinq.org](https://support.osinq.org/). GitHub Pages serves the main
site and its policies from the repository’s `docs/` folder. This directory
contains the code, D1 database schema and deployment configuration.

## 1. Create the D1 database

Install Node.js 22.19.0 or newer. From the repository root, run:

```sh
cd worker
npm ci
npm test
npx wrangler login
npx wrangler d1 create osinq-support --jurisdiction=eu
```

Copy the returned database UUID into `database_id` under `[[d1_databases]]`
in `wrangler.toml`, then apply the schema:

```sh
npx wrangler d1 migrations apply osinq-support --remote
```

D1 creates the database from the SQL migration when you apply it. The
database starts empty. The SQL file contains the schema. Supporter records
are never written to GitHub. [Cloudflare D1 setup](https://developers.cloudflare.com/d1/get-started/)

## 2. Configure ORCID, Turnstile and email

| Service | Setting |
| --- | --- |
| ORCID Public API, production | Register a client for this nonprofit pilot. Set the exact redirect URI to `https://support.osinq.org/orcid/callback`. The Worker requests `/authenticate`. |
| Cloudflare Turnstile | Create a widget for the `support.osinq.org` hostname and copy the site key and secret key. |
| Cloudflare Email Sending | Onboard the sending domain `osinq.org`, add the DNS records Cloudflare supplies, and verify your private receiving inbox. The configured sender is `contact-form@osinq.org`. If you change it, update both `CONTACT_FROM` and `allowed_sender_addresses` in `wrangler.toml`. |
| Cloudflare Worker Custom Domain | Leave the custom domain set to `support.osinq.org`. With the zone active in Cloudflare, Wrangler creates the DNS record and Cloudflare provisions TLS. Remove a conflicting record at that hostname if Cloudflare flags one. |

[ORCID credentials](https://info.orcid.org/documentation/integration-guide/registering-a-public-api-client/) ·
[Turnstile widget setup](https://developers.cloudflare.com/turnstile/get-started/) ·
[Email Sending setup](https://developers.cloudflare.com/email-service/get-started/send-emails/) ·
[Worker custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

## 3. Deploy with secrets

Copy the private example file and fill in the values locally. Generate a
random `SUPPORT_SESSION_SECRET` with `openssl rand -hex 32`. Put your verified
receiving inbox in `CONTACT_TO`.

```sh
cp .dev.vars.example .dev.vars
npx wrangler deploy --secrets-file .dev.vars
```

Keep `.dev.vars` out of Git. The deploy command uploads its values as
Worker secrets. For later updates to any individual value, use
`npx wrangler secret put SECRET_NAME`. The Worker’s email address for
incoming contact requests is held in the private `CONTACT_TO` setting and
does not appear in the public page. Cloudflare’s Free plan permits sending
to verified recipients. Visitors supply a Reply-To address so you can
reply from your inbox. The Worker does not mail visitors on submission.

[Wrangler deploy options](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy) ·
[Email Service limits](https://developers.cloudflare.com/email-service/platform/limits/)

## 4. Check the live flow

1. Open `https://support.osinq.org/` and start ORCID sign-in. Check that the
   directory remains empty until you confirm the statement and publish.
2. Sign in again, update the optional institution, and confirm the same
   ORCID iD has exactly one entry. Withdraw your test entry and check that
   it disappears immediately from the list.
3. Submit the contact form yourself, complete Turnstile, and check that
   the message reaches your verified inbox. The Worker confirms that
   Cloudflare accepted the message. Inbox filters can affect final delivery.
4. Push the updated `docs/` folder to GitHub Pages and check **Show support**,
   **Contact**, **Privacy policy**, and **Data policy** from the main site.

## How data is handled

- ORCID authenticates control of the iD. The signup form lets the signer
  confirm their name and optionally enter a self-reported institution.
  The access token is discarded. The short-lived, signed cookies contain
  only the sign-in state or the authenticated iD and proposed name. The
  Worker checks that write requests originate from the support site.
- The D1 table contains only the three directory fields, the latest
  confirmation timestamp and the version of the support statement. A
  withdrawal deletes the row. The site marks the list `noindex` and
  `no-store`; public visitors can still access or copy it.
- Contact and removal requests go to email after server-side Turnstile
  verification. Do not remove someone else’s entry solely on the strength
  of an unauthenticated email. Confirm the requester controls the listed
  iD or establish their authority before deleting an entry manually.
  Keep messages only as long as needed for the request or a legal
  obligation. The form does not store messages in D1.
- The pilot policies assume Cloudflare Free’s seven-day D1 recovery window.
  Update the notice if you change the plan or data practices. Do not
  republish supporter rows from a historical recovery copy, since it may
  contain withdrawn consent. If the live register cannot be recovered
  without doing so, start an empty register and reopen signups. Keep Worker
  request observability disabled unless you review the privacy implications
  and update the policy.
- Confirm the controller details and the safeguards applicable to any
  international transfers before enabling signups. The EU D1 jurisdiction
  applies to D1, while GitHub, ORCID, Turnstile and email also process data.

For an authorized manual removal, open the D1 console and use this query
with the requester’s authenticated, validated ORCID iD in place of the
example:

```sql
DELETE FROM supporters WHERE orcid = '0000-0002-1825-0097';
```

## Local checks

`npm test` exercises the Worker against the actual SQLite migration with
simulated ORCID, Turnstile and email. To preview layouts locally with an
empty D1 database, run `npx wrangler d1 migrations apply osinq-support --local`
and `npx wrangler dev --var SUPPORT_ORIGIN:http://localhost:8787`. Use a
separate Cloudflare staging hostname and ORCID Sandbox credentials for an
interactive integration test. Set `ORCID_ENVIRONMENT = "sandbox"` there and
keep the staging database separate from the public register.

The [ORCID iD icon](https://info.orcid.org/brand-guidelines/) is an ORCID trademark and is used under its brand guidelines.
