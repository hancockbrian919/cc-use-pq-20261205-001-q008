export const schema = `
CREATE TABLE IF NOT EXISTS desk (
  singleton INTEGER PRIMARY KEY CHECK (singleton=1), id TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS outlet (
  id TEXT PRIMARY KEY, label TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS operator (
  id TEXT PRIMARY KEY, outlet TEXT REFERENCES outlet(id),
  role TEXT NOT NULL CHECK (role IN ('registrar','supervisor','preparer','checker','explainer','receiver','auditor')),
  CHECK ((role IN ('preparer','checker','explainer','receiver')) = (outlet IS NOT NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS enrollment (
  id TEXT PRIMARY KEY, holder TEXT NOT NULL, outlet TEXT NOT NULL REFERENCES outlet(id),
  public_key TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, nonce TEXT NOT NULL UNIQUE,
  starts INTEGER NOT NULL, ends INTEGER NOT NULL, expires INTEGER NOT NULL,
  registrar TEXT NOT NULL REFERENCES operator(id), predecessor TEXT REFERENCES enrollment(id),
  proof TEXT, accepted_at INTEGER, decision TEXT CHECK (decision IN ('accepted','returned')),
  supervisor TEXT REFERENCES operator(id), decision_note TEXT, decided_at INTEGER, proof_at INTEGER,
  closed_at INTEGER, closure TEXT CHECK (closure IN ('planned','suspect')),
  close_note TEXT, closer TEXT REFERENCES operator(id), CHECK (starts<ends)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS enrollment_current ON enrollment(holder)
  WHERE decision='accepted' AND closed_at IS NULL;
CREATE TABLE IF NOT EXISTS disclosure (
  id TEXT PRIMARY KEY, outlet TEXT NOT NULL REFERENCES outlet(id), subject TEXT NOT NULL,
  predecessor TEXT REFERENCES disclosure(id), component TEXT NOT NULL, seal TEXT NOT NULL,
  starts INTEGER NOT NULL, ends INTEGER NOT NULL, created_at INTEGER NOT NULL,
  preparer TEXT NOT NULL REFERENCES operator(id), checker TEXT REFERENCES operator(id),
  reviewed_at INTEGER, review TEXT CHECK (review IN ('approved','returned')), review_note TEXT,
  published_at INTEGER, replaced_at INTEGER, retired_at INTEGER, retirement TEXT,
  CHECK (starts<ends)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_disclosure ON disclosure(outlet,subject)
 WHERE published_at IS NOT NULL AND replaced_at IS NULL AND retired_at IS NULL;
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY, disclosure TEXT NOT NULL REFERENCES disclosure(id), credential TEXT NOT NULL REFERENCES enrollment(id),
  officer TEXT NOT NULL REFERENCES operator(id), nonce TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, deadline INTEGER NOT NULL, opened_at INTEGER, opening TEXT,
  closed_at INTEGER, closing TEXT, CHECK(created_at<deadline)
) STRICT;
CREATE INDEX IF NOT EXISTS session_scope ON session(disclosure, credential, closed_at);
CREATE TABLE IF NOT EXISTS receipt (
  id TEXT PRIMARY KEY, session TEXT NOT NULL UNIQUE REFERENCES session(id), at INTEGER NOT NULL,
  proof TEXT NOT NULL, format TEXT NOT NULL, view_hash TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS decision (
  id TEXT PRIMARY KEY, session TEXT NOT NULL UNIQUE REFERENCES session(id), receipt TEXT NOT NULL REFERENCES receipt(id),
  at INTEGER NOT NULL, verdict TEXT CHECK (verdict IN ('confirmed','declined')) NOT NULL,
  proof TEXT NOT NULL, restricted_at INTEGER, reason TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS handoff (
  id TEXT PRIMARY KEY, decision TEXT NOT NULL UNIQUE REFERENCES decision(id), outlet TEXT NOT NULL REFERENCES outlet(id),
  officer TEXT NOT NULL REFERENCES operator(id), issued_at INTEGER NOT NULL, expires INTEGER NOT NULL,
  packet TEXT NOT NULL, seal TEXT NOT NULL, voided_at INTEGER, void_reason TEXT,
  CHECK (issued_at<expires)
) STRICT;
CREATE INDEX IF NOT EXISTS handoff_outlet ON handoff(outlet,expires);
CREATE TABLE IF NOT EXISTS use_record (
  id TEXT PRIMARY KEY, handoff TEXT NOT NULL UNIQUE REFERENCES handoff(id),
  officer TEXT NOT NULL REFERENCES operator(id), at INTEGER NOT NULL, purpose TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS response (
  id TEXT PRIMARY KEY, used TEXT NOT NULL UNIQUE REFERENCES use_record(id),
  officer TEXT NOT NULL REFERENCES operator(id), at INTEGER NOT NULL,
  resolution TEXT NOT NULL CHECK (resolution IN ('removed','replaced')),
  successor TEXT REFERENCES use_record(id), note TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS journal (
  seq INTEGER PRIMARY KEY, request TEXT NOT NULL UNIQUE, operator TEXT NOT NULL, happened_at INTEGER NOT NULL,
  action TEXT NOT NULL, input_hash TEXT NOT NULL, output TEXT NOT NULL, output_hash TEXT NOT NULL,
  parent TEXT NOT NULL, hash TEXT NOT NULL UNIQUE
) STRICT;
`;
