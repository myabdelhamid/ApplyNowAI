-- Whole profile texts instead of vector search. Safe to run more than once. New installs get the same
-- table from sql/init.sql. Run this before importing the workflows, then run 00 Ingest Profile.
-- The old vector table applypilot_profile is no longer read and is left in place.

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

-- Keep the letters that were approved in chat.
DO $$ BEGIN
  IF to_regclass('public.applypilot_profile') IS NOT NULL THEN
    INSERT INTO profile_docs (doc_type, source, title, session_id, content)
    SELECT 'past_letter', 'approved', metadata->>'title', metadata->>'session_id', text
    FROM applypilot_profile o
    WHERE metadata->>'source' = 'approved'
      AND NOT EXISTS (SELECT 1 FROM profile_docs p WHERE p.source = 'approved' AND p.content = o.text);
  END IF;
END $$;
