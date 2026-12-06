-- Requests are run-specific. Acquisition and analysis are shared across the lab by Hub DOI key.
CREATE TABLE fulltext_request (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL,
  hub_project_id TEXT,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE fulltext_task (
  doi_key TEXT PRIMARY KEY NOT NULL,
  doi TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'downloading', 'analysing', 'ready', 'failed', 'not_found')),
  hub_status TEXT,
  hub_sent_at TEXT,
  checked_at TEXT,
  source TEXT,
  sha256 TEXT,
  paper_id TEXT,
  reason TEXT,
  detail TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX fulltext_task_state ON fulltext_task (state);

CREATE TABLE fulltext_item (
  request_id TEXT NOT NULL REFERENCES fulltext_request(id),
  doi_key TEXT NOT NULL REFERENCES fulltext_task(doi_key),
  doi TEXT NOT NULL,
  required INTEGER NOT NULL CHECK (required IN (0, 1)),
  PRIMARY KEY (request_id, doi_key)
);
CREATE INDEX fulltext_item_task ON fulltext_item (doi_key);
