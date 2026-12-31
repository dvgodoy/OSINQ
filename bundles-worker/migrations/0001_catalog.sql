CREATE TABLE papers (
  doi_key TEXT PRIMARY KEY NOT NULL,
  doi TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  authors TEXT NOT NULL,
  year INTEGER
) STRICT;

CREATE TABLE claims (
  paper_key TEXT NOT NULL REFERENCES papers(doi_key),
  claim_key TEXT NOT NULL,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  locator TEXT NOT NULL,
  PRIMARY KEY (paper_key, claim_key)
) STRICT;

CREATE TABLE bundles (
  id TEXT PRIMARY KEY NOT NULL,
  paper_key TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  version TEXT NOT NULL,
  record_url TEXT UNIQUE,
  version_doi TEXT UNIQUE,
  file_url TEXT,
  archive_sha256 TEXT NOT NULL,
  archive_bytes INTEGER NOT NULL,
  manifest TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('prepared', 'listed', 'paused')),
  verified_at TEXT,
  supersedes_id TEXT,
  UNIQUE (paper_key, claim_key, version),
  UNIQUE (paper_key, claim_key, id),
  FOREIGN KEY (paper_key, claim_key, supersedes_id) REFERENCES bundles(paper_key, claim_key, id),
  CHECK (supersedes_id IS NULL OR supersedes_id <> id),
  FOREIGN KEY (paper_key, claim_key) REFERENCES claims(paper_key, claim_key),
  CHECK (state <> 'listed' OR (record_url IS NOT NULL AND file_url IS NOT NULL AND verified_at IS NOT NULL))
) STRICT;
CREATE INDEX bundles_paper ON bundles(paper_key, claim_key, state);

CREATE TABLE reviewers (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE assessments (
  id TEXT PRIMARY KEY NOT NULL,
  reviewer_id TEXT NOT NULL REFERENCES reviewers(id),
  bundle_id TEXT NOT NULL REFERENCES bundles(id),
  public_credit TEXT NOT NULL,
  draft_json TEXT,
  public_json TEXT,
  published_at TEXT,
  UNIQUE (reviewer_id, bundle_id),
  CHECK ((public_json IS NULL) = (published_at IS NULL))
) STRICT;
CREATE INDEX assessments_bundle ON assessments(bundle_id, published_at);

CREATE TABLE assessment_archives (
  assessment_id TEXT PRIMARY KEY NOT NULL REFERENCES assessments(id),
  state TEXT NOT NULL CHECK (state IN ('pending', 'retry_pending', 'archived', 'needs_recovery')),
  provider_mode TEXT NOT NULL CHECK (provider_mode IN ('sandbox', 'production')),
  create_started INTEGER NOT NULL DEFAULT 0 CHECK (create_started IN (0, 1)),
  draft_id INTEGER,
  doi TEXT UNIQUE,
  record_url TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
) STRICT;
CREATE INDEX archives_queue ON assessment_archives(state, next_attempt, lease_until);
