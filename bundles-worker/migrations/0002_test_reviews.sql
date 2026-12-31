ALTER TABLE reviewers ADD COLUMN last_signed_in_at TEXT;
ALTER TABLE assessments ADD COLUMN draft_updated_at TEXT;
ALTER TABLE assessments ADD COLUMN withdrawn_at TEXT;
ALTER TABLE assessments ADD COLUMN pilot_notice_version TEXT;
ALTER TABLE assessment_archives ADD COLUMN sandbox_reference TEXT;

-- Give existing drafts and inactive identities a full retention window after upgrade.
UPDATE reviewers SET last_signed_in_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
UPDATE assessments SET draft_updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE published_at IS NULL;

CREATE UNIQUE INDEX assessment_sandbox_reference ON assessment_archives(sandbox_reference)
  WHERE sandbox_reference IS NOT NULL;
