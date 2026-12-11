-- A project's container with its point clouds, made on request by the
-- service rail-across-cloudjobs (`crates/server/src/container.rs`): a
-- container may take minutes, longer than a request may wait. The browser
-- asks for it, asks how far it is, and fetches it once it is ready; it is kept
-- a day, then swept away with its row.
-- status: queued → running → ready, or failed on the way.
CREATE TABLE project_container (
  id          TEXT    PRIMARY KEY,
  project_id  TEXT    NOT NULL REFERENCES project(id),
  status      TEXT    NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  encoding    TEXT    NOT NULL CHECK (encoding IN ('laz', 'draco')),
  -- the file rail-across-1.0 the browser made, until the container holds it
  file        TEXT    NOT NULL,
  -- the clouds asked for (JSON ids); once ready, those it carries
  clouds      TEXT    NOT NULL DEFAULT '[]',
  progress    REAL,
  bytes       INTEGER,
  error       TEXT,
  created_by  INTEGER NOT NULL REFERENCES user(id),
  created_at  TEXT    NOT NULL,
  started_at  TEXT,
  finished_at TEXT
);
CREATE INDEX project_container_status ON project_container(status);
