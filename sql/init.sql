CREATE EXTENSION IF NOT EXISTS vector;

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
