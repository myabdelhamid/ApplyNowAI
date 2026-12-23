-- Tailored CV. Safe to run more than once. New installs get the same from sql/init.sql.

-- The stored CV as structured data. One row, replaced by 00 Ingest Profile.
CREATE TABLE IF NOT EXISTS cv_master (
  id         int PRIMARY KEY,
  content    jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- CV questions and answers of a chat: {"status": "asking" | "answered", "questions": [...], "answers": [...], ...}.
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS cv jsonb;

-- Finished CVs, deleted after 24 hours.
CREATE TABLE IF NOT EXISTS cv_files (
  id         uuid PRIMARY KEY,
  session_id text,
  pdf        bytea NOT NULL,
  tex        text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
