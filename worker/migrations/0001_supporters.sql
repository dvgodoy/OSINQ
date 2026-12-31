CREATE TABLE supporters (
  orcid TEXT PRIMARY KEY NOT NULL CHECK (length(orcid) = 19),
  full_name TEXT NOT NULL CHECK (length(trim(full_name)) BETWEEN 1 AND 160),
  institution TEXT CHECK (institution IS NULL OR length(trim(institution)) BETWEEN 1 AND 200),
  statement_version TEXT NOT NULL,
  confirmed_at TEXT NOT NULL
) STRICT;

CREATE INDEX supporters_public_order
ON supporters (full_name COLLATE NOCASE, orcid);
