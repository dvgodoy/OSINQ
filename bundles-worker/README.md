# OSINQ Bundles · Phase 1

A test-only proof of concept for the OSINQ proposal, using public evidence listed from Zenodo Sandbox. The paper DOI groups claims. Each claim can have several evidence versions. Each version can receive independent assessments from multiple reviewers, including assessments that disagree.

This folder runs the separate Worker for `bundles.osinq.org`. It includes the Worker, static assets, D1 migration, catalog import command, integration tests, and the original Palmer Penguins pilot ZIP. The main website and the Support Worker have their own deployments.

## How a review works

| Who | Action | Public result |
| --- | --- | --- |
| Evidence contributor | Freeze the instructions, data or pinned data references, code, claim, and already computed outputs. Publish the exact ZIP under their own Zenodo Sandbox account. | One versioned evidence record, alongside the source paper and data links. |
| Catalog operator | Run the supplied import command with the version record URL. The importer downloads the ZIP and validates its size and SHA-256 against the catalog entry. | Evidence opens for self-selected reviews. This is a catalog operation. |
| Reviewer | Browse without signing in, download from Zenodo, then use ORCID to save an assessment to this version. Record the review scope, observations, limitations, and whether prior assessments were consulted. | The draft stays private. Other reviewers can start at any time. |
| Reviewer | Preview the structured public report under its generated alias, select a license, and confirm public test publication. | Stable OSINQ URL and machine-readable JSON immediately. |
| Worker | If the reviewer separately opts in, archive a structured copy with project credit in Zenodo Sandbox and add the archive link. | A public Sandbox test record. |

The pilot compares reported values with observed values and records the result of the claim's assertion separately. A reviewer can reproduce a failure or record a blocked check. Independence is self-declared. The review runs on the reviewer's machine or computing environment. GitHub is optional for building the evidence and is unnecessary for reviewing.

## 1. Set up Cloudflare

Copy `bundles-worker/` to the OSINQ repository root, next to the existing `worker/`. Use Node.js 22.19 or later.

~~~sh
cd bundles-worker
npm ci
npm test
npx wrangler login
npx wrangler d1 create osinq-bundles --jurisdiction=eu
~~~

Replace the placeholder `database_id` in `wrangler.toml` with the reported UUID. Apply the migration and seed the Palmer Penguins entry.

~~~sh
npx wrangler d1 migrations apply DB --remote
npm run catalog -- --remote
~~~

The initial catalog card says **Deposit pending**. The D1 binding connects the Worker to the database. The custom-domain entry in `wrangler.toml` connects the hostname to the Worker. Cloudflare manages the DNS record and certificate for the custom domain in the `osinq.org` zone. Clear a conflicting DNS record for `bundles.osinq.org` before attaching it, if one exists. [Cloudflare custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

## 2. Configure ORCID and Zenodo

In ORCID Developer Tools, add the following redirect URI to the existing OSINQ Public API client. Use the same client ID and secret if the Support Worker already uses that client.

~~~text
https://bundles.osinq.org/orcid/callback
~~~

The client requests `/authenticate`. Reviewer sign-in derives a private account key from the verified ORCID iD. It stores neither the raw iD nor ORCID's token and does not create an entry in the public supporters list. Set `ORCID_MODE = "sandbox"` to use ORCID Sandbox credentials, or `"production"` for the ORCID Registry. [ORCID Public API registration](https://info.orcid.org/documentation/integration-guide/registering-a-public-api-client/)

Create a token in the Zenodo Sandbox account authorized to archive OSINQ reviews. Give it `deposit:write` and `deposit:actions`. The supplied configuration targets Zenodo Sandbox. [Zenodo deposit API](https://developers.zenodo.org/)

~~~sh
cp .dev.vars.example .dev.vars
openssl rand -hex 32
openssl rand -hex 32
~~~

Fill in `.dev.vars` using the ORCID client details, the two distinct generated values, and the Zenodo token. Keep `REVIEWER_ID_SECRET` stable because it controls account continuity. Rotating `SESSION_SECRET` signs reviewers out and preserves draft ownership. Keep both out of version control.

~~~sh
npx wrangler deploy --secrets-file .dev.vars
~~~

## 3. Open the Palmer Penguins bundle

1. In Zenodo Sandbox, create an upload and attach `catalog/OSINQ-Phase-1-Pilot.zip` **as one file**, with the original name and bytes. Use the actual bundle creators in the record. The original paper is `10.32614/RJ-2022-020` and the source package release is `10.5281/zenodo.3960218`. Link them with **References** and **Is derived from**, respectively. The ZIP references the original data and includes the code, four outcome definitions, executable claim check, and initial results.
2. Publish the Sandbox upload. Copy the version record's URL. The original dataset release DOI is a source reference and cannot activate this catalog entry.
3. Run this command after substituting the numeric version record ID.

~~~sh
npm run catalog -- --remote --record https://sandbox.zenodo.org/records/YOUR_RECORD_ID
~~~

The portal should now show **Open for test review** and an unauthenticated **Download from Zenodo** link. Invite two people to review the same version. Each can publish a separate report from their own ORCID session. In Sandbox, the archive link is a test record URL.

### Keep the live example test-only

Keep `ZENODO_MODE = "sandbox"`. Production records can be browsed as evidence, and the review handler only accepts tests for listed Sandbox evidence. Only reports confirmed under the current test workflow can appear publicly. Archive opt-in is separate and is available when the Sandbox token is configured. The archive copy excludes the generated reviewer alias, the OSINQ report ID and URL, the private account key, and the ORCID iD.

For an existing deployment, apply the new Bundles D1 migration before redeploying the Bundles Worker:

~~~sh
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
~~~

Commit the `docs/` changes to the GitHub Pages branch and deploy `worker/` from its own directory to enable the assessment-reporting contact topic and updated supporter consent. The existing Palmer evidence record can remain in the catalog.

## Add a claim or a new version

Start from `catalog/palmer-penguins.json` and save a new manifest with its matching ZIP alongside it. Each claim needs its own `claim.key` under the paper DOI and exactly identifies which assertion and measurements the reviewer should check. Reuse an existing paper DOI and slug to group related claims. If a distinct version of an existing claim is needed, keep the claim key, set a new bundle ID and version, and set `supersedes_id` to the preceding bundle ID. Publish the new exact evidence ZIP under its own version record. Existing assessments continue to point to the original bundle.

Record the archive byte count and SHA-256 using `wc -c` and `shasum -a 256`. The importer verifies the registered ZIP up to 32 MB. Store large inputs in a stable external record and document access in the bundle. This pilot supports structured numeric outcomes and optional observation counts.

~~~sh
npm run catalog -- --remote --config catalog/other-claim.json --record https://sandbox.zenodo.org/records/YOUR_RECORD_ID
~~~

To pause a listing if its archive is withdrawn or inaccessible, use `--pause` with the original catalog manifest. This preserves assessments and blocks new publications. To open it again, rerun the import with the same verified record. Run the import against the stored URL to recheck the archive manually. Scheduled archive jobs process assessments.

## Inspect the archive queue

The schedule processes one queued assessment every five minutes. Brief failures are retried, reusing the existing deposition. Inspect unresolved jobs with:

~~~sh
npx wrangler d1 execute DB --remote --command "SELECT assessment_id, state, draft_id, sandbox_reference, last_error FROM assessment_archives WHERE state <> 'archived'"
~~~

`needs_recovery` means Zenodo may have received a create request but the Worker could not confirm one exact matching deposit. Locate the authorized account's deposition using the full `OSINQ Sandbox archive reference` followed by the stored `sandbox_reference` in the description. Confirm its identity before restoring the actual deposition ID to `draft_id`, setting `state='retry_pending'` and clearing `lease_until` and `next_attempt`. If the account definitively contains no matching deposition, clear `create_started` and reset the same retry fields. Keep the public assessment ID and job row. The next scheduled run checks the deposition before uploading or publishing.

## Handle correction and removal requests

The shared contact form has topics for test assessments, privacy, and supporter removal. For a privacy request, verify the requester as appropriate and respond within the applicable timeframe. A report URL identifies the record, but by itself does not prove that the requester wrote it. With an authenticated ORCID iD, the same `reviewerKey` derivation in `src/index.js` can find the internal reviewer key without storing the raw iD. Keep requests and identities out of public issues and test archives.

For a confirmed removal or temporary restriction, use the exact assessment UUID in the D1 dashboard. The following update removes the public page, JSON, listing, and count and excludes the record from future archive selection. Retain the archive queue row until reconciliation is complete.

~~~sql
UPDATE assessments
SET withdrawn_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id = 'ASSESSMENT_UUID' AND published_at IS NOT NULL AND withdrawn_at IS NULL;

SELECT state, draft_id, record_url, sandbox_reference, lease_until
FROM assessment_archives
WHERE assessment_id = 'ASSESSMENT_UUID';
~~~

An external request already in flight can finish after the update. Wait for any lease to expire, then recheck the same archive row and the authorized Sandbox account. Resolve any draft by ID or archive reference. Delete or request removal from Zenodo where required and check what metadata remains. Record what you did, inform the requester, and erase or correct local records when due. For erasure, remove the dependent archive row before the assessment row and remove the reviewer row only if no remaining records need it. Keep any administrative evidence of a request only for a documented purpose and period. [Zenodo record removal policy](https://support.zenodo.org/help/en-gb/1-upload-deposit/215-can-i-delete-my-record-after-publishing)

A daily scheduled job removes abandoned drafts and unused reviewer identifiers after 30 days. Review both published records and unresolved requests periodically. Before making a restored D1 database public, reapply withdrawals, corrections, and erasure actions taken since the restore point.

## Local verification

~~~sh
npx wrangler d1 migrations apply DB --local
npm run catalog -- --local
npm run dev
npm test
~~~

The tests use SQLite and mock ORCID and Zenodo responses. They exercise DOI grouping, open downloads, concurrent assessments, draft and identity privacy, repeated publication, and archival recovery after a lost response. Verify real credentials and the actual Sandbox round trip as part of deployment.
