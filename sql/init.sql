CREATE TABLE app_sessions (
  session_id     text PRIMARY KEY,
  posting_url    text,
  brief          jsonb,
  draft          jsonb,
  review         jsonb,
  revisions      int NOT NULL DEFAULT 0,
  review_history jsonb NOT NULL DEFAULT '[]',
  approved_at    timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Public demo: one row per chat message, for the daily message cap.
CREATE TABLE IF NOT EXISTS demo_messages (
  id         bigserial PRIMARY KEY,
  session_id text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);

-- The CV, projects and past letters as whole texts. 00 Ingest Profile replaces the rows with
-- source 'file'; letters approved in chat have source 'approved' and stay.
CREATE TABLE IF NOT EXISTS profile_docs (
  id         bigserial PRIMARY KEY,
  doc_type   text NOT NULL, -- cv, project or past_letter
  source     text NOT NULL,
  title      text,
  session_id text,
  content    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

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
