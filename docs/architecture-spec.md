# ApplyNow AI — Architecture Spec

Nov 5, 2026 · @Marwan Abdelhamid

## Overview

ApplyNow AI is a chat-based job application agent built in n8n: the user pastes a job posting URL (or the posting text) and gets back a fit analysis, a tailored cover letter and interview prep notes, and the application is logged to a Google Sheet. Follow-up messages ("make it shorter", "more formal", "write it in German") revise the last result.

The project exists to demonstrate five agent design patterns in one small, demo-able system, built in about one week by a first-time n8n user.

| Pattern | Where it lives in ApplyNow AI |
| --- | --- |
| Tool Use | Fetch the posting URL, web search about the company (the researcher agent decides what to search), read and write Google Sheets, read and write the vector store |
| Plan and Execute | A Planner LLM step turns the posting into an ordered JSON plan; an Executor loop runs each step and passes earlier results into later ones |
| Orchestrator-Worker | The main workflow delegates to three worker sub-workflows (Posting Analyzer, Company Researcher, CV Matcher) and synthesizes their outputs into one brief for the Writer |
| Reflection | A Reviewer sub-workflow scores the draft against the posting and the CV evidence, flags invented claims, and sends it back for revision (max 2 revisions) |
| Memory and Context | Short-term: Postgres chat memory per session plus a session state table. Long-term: pgvector store of the user's CV, projects and approved past letters, retrieved by relevance |

**Inputs:** a job posting URL or pasted posting text, via the n8n chat window.

**Outputs (in chat):** fit score with matched requirements and gaps, cover letter, 5 likely interview questions with talking points, 3 questions to ask the interviewer, and any reviewer warnings.

## Instructions for Claude Code

Claude Code should generate everything needed to run ApplyNow AI locally, and the user imports the n8n workflows through the n8n UI. n8n workflows are JSON files; the user is new to n8n, so explain each workflow in the README.

**Generate these artifacts:**

1. `docker-compose.yml` running n8n and Postgres with the pgvector extension, plus `.env.example`.
2. `sql/init.sql` creating the session state and application log tables (the vector table is created by the n8n PGVector node).
3. One importable workflow JSON per workflow listed in the Workflows section, in `workflows/`.
4. Sample profile data in `data/profile/` (placeholders the user replaces with his real CV and projects).
5. `README.md`: setup steps, how to import workflows, how to create credentials in the n8n UI, how to run the demo, and a pattern-by-pattern explanation.
6. `docs/architecture.md` with a Mermaid version of the system flow.

**Constraints:**

- **Match the installed n8n version.** Node type names and `typeVersion` values change between n8n releases. Before writing workflow JSON, ask the user to export one small workflow from his own n8n instance (or run `docker compose exec n8n n8n --version`) and match its node format. Expect to fix a few nodes after import; keep the JSON minimal so fixes are easy.
- **No secrets in the repo.** Credentials (LLM key, Tavily key, Google OAuth, Postgres) are created in the n8n UI and referenced by name only. `.env` is git-ignored.
- **Prefer built-in nodes** (AI Agent, Basic LLM Chain, Structured Output Parser, Postgres Chat Memory, PGVector Vector Store, Call n8n Workflow Tool, Execute Workflow, Loop Over Items, Switch, Code, HTTP Request, Google Sheets, Chat Trigger). Use Code nodes only for small data shaping, not business logic.
- **Every LLM step that feeds another step returns JSON** validated by a Structured Output Parser using the schemas in the Data contracts section.
- **Keep model names configurable.** Use a cheap, fast model for workers and the planner, and a stronger model for the Writer and Reviewer. Check the provider's current model list rather than hard-coding names from memory.
- Build in the milestone order at the end of this doc; each milestone must run end to end before the next starts.

## Tech stack and repo structure

Everything runs locally in Docker for €0, except LLM API usage (expected €2–10 for the build week).

| Component | Choice | Notes |
| --- | --- | --- |
| Orchestration | n8n Community Edition, self-hosted | Docker container, port 5678 |
| Database | Postgres with pgvector (`pgvector/pgvector` image) | One database for n8n data, chat memory, session state, application log and vectors |
| LLM | OpenAI, Anthropic or Gemini, configurable | Cheap model for workers and planner, stronger model for Writer and Reviewer |
| Embeddings | Provider embedding model | Dimension must match the pgvector table |
| Web search | Tavily | Tavily node if the installed n8n version has one, otherwise HTTP Request to the Tavily search API |
| Application log | Google Sheets | One sheet, one row per application |
| UI | n8n Chat Trigger | Built-in hosted chat page, no frontend to build |

```
applypilot/
├── docker-compose.yml
├── .env.example
├── .gitignore
├── README.md
├── sql/
│   └── init.sql
├── data/
│   └── profile/
│       ├── cv.md
│       ├── projects.md
│       └── past_letters/
├── workflows/
│   ├── 00_ingest_profile.json
│   ├── 01_main_orchestrator.json
│   ├── 10_worker_posting_analyzer.json
│   ├── 11_worker_company_researcher.json
│   ├── 12_worker_cv_matcher.json
│   ├── 20_writer.json
│   ├── 21_reviewer.json
│   └── 30_logger.json
└── docs/
    ├── architecture.md
    └── demo-script.md
```

## System flow

&#91;embedded content: ApplyNow AI flow · 3 workers, 1 review loop\]

A new posting goes through the planner, the three workers and the write-and-review loop; a follow-up message skips all of that and revises the stored letter. Claude Code should reproduce this flow as Mermaid in `docs/architecture.md`.

## Workflows

ApplyNow AI is eight n8n workflows: one main orchestrator, one ingestion workflow, and six sub-workflows that start with a "When Executed by Another Workflow" trigger.

### 00 Ingest Profile (run manually)

Loads the user's profile into long-term memory. Run once at setup and again whenever the CV changes.

1. Manual Trigger.
2. Read the files in `data/profile/` (mounted into the n8n container) or a Google Drive folder.
3. Default Data Loader with metadata `{doc_type: cv | project | past_letter, title}`.
4. Recursive Character Text Splitter (about 800 characters, 100 overlap).
5. PGVector Vector Store, insert mode, collection `applypilot_profile`.

### 01 Main Orchestrator

The entry point and the Plan-and-Execute core.

1. **Chat Trigger** (public chat page on). Gives `sessionId` and `chatInput`.
2. **Classify input** (Code node): `new_posting_url` if the message contains a URL, `new_posting_text` if it is longer than about 400 characters, otherwise `follow_up`.
3. **Switch** on that type.
4. **Follow-up branch:** load the last result from `app_sessions` (Postgres), then an AI Agent with Postgres Chat Memory (window of 10 messages) revises the letter or answers the question; store the new version; reply.
5. **New posting branch:** fetch the posting with HTTP Request (URL case), convert HTML to text (Markdown node or a Code node that strips tags), and truncate to about 12,000 characters.
6. **Planner** (Basic LLM Chain plus Structured Output Parser): returns a `Plan` (see Data contracts).
7. **Executor loop:** Split Out the plan steps, then Loop Over Items. A Switch on `step.action` routes each step to Execute Workflow for the matching worker. After each step, a Code node merges the result into one `state` object, and the next step receives the whole `state`.
8. **Synthesize:** a Code node builds a compact `Brief` from `state` (posting requirements, company summary, matched evidence, gaps). Raw HTML and search results are dropped here.
9. **Write and review loop:** Execute Workflow 20 Writer, then Execute Workflow 21 Reviewer. An IF node checks `review.pass`. On fail with `iteration < 2`, call the Writer again with `revision_instructions`. Otherwise continue and attach any open issues as warnings.
10. **Save:** upsert the result into `app_sessions`; Execute Workflow 30 Logger.
11. **Respond** to the chat with the formatted output.

### 10 Worker: Posting Analyzer

Input: posting text. One Basic LLM Chain plus Structured Output Parser returns a `PostingAnalysis`. No tools.

### 11 Worker: Company Researcher

Input: company name, role title, posting text. This is the clearest Tool Use example: an **AI Agent** node with two tools, Tavily search and HTTP Request (fetch a page), and a cap of 6 tool calls. The agent decides what to search (products, recent news, tech stack signals, culture) and returns a `CompanyResearch` with a source URL for every claim.

### 12 Worker: CV Matcher

Input: `PostingAnalysis`. For each must-have requirement, query the PGVector store (top 3 chunks, `applypilot_profile`). Then one LLM Chain returns a `CvMatch`: evidence per requirement with the chunk it came from, gaps, a 0–100 fit score and a suggested angle for the letter.

### 20 Writer

Input: `Brief`, optional `revision_instructions`, optional user preferences from the chat (language, length, tone). Also retrieves the 2 most similar approved past letters from the vector store as style examples. Returns a `Draft`.

### 21 Reviewer (Reflection)

Input: `Draft`, `Brief`, `CvMatch`. One LLM Chain at temperature 0 returns a `Review`. It checks requirement coverage, factual grounding against CV evidence, tone, length, and language. Any claim not backed by `CvMatch.matched` evidence goes into `fabricated_claims` and makes `pass` false.

### 30 Logger

Appends one row to the Google Sheet: date, company, role, URL, fit score, review passed (yes/no), number of revisions, status (`Drafted`). The user updates status by hand later (Applied, Interview, Rejected, Offer).

## Data contracts

Every handoff between components is one of these JSON shapes; Claude Code turns each into a Structured Output Parser schema. Fields marked `?` are optional.

**Plan** (Planner → Executor). `action` is a closed set, so the Executor's Switch can route it.

```json
{
  "steps": [
    {"id": 1, "action": "analyze_posting", "depends_on": [], "reason": "string"},
    {"id": 2, "action": "research_company", "depends_on": [1], "reason": "string"},
    {"id": 3, "action": "match_cv", "depends_on": [1], "reason": "string"}
  ],
  "notes": "string?"
}
```

Allowed actions: `analyze_posting`, `research_company`, `match_cv`. The Planner may skip `research_company` (for example, when the company is anonymous or a recruiting agency) and must say why in `reason`.

**PostingAnalysis** (worker 10)

```json
{
  "company": "string", "role_title": "string", "location": "string?",
  "seniority": "junior | mid | senior | unknown",
  "posting_language": "en | de",
  "must_have": ["string"], "nice_to_have": ["string"],
  "responsibilities": ["string"], "keywords": ["string"]
}
```

**CompanyResearch** (worker 11)

```json
{
  "summary": "string",
  "products": ["string"],
  "recent_news": [{"title": "string", "url": "string", "date": "string?"}],
  "tech_stack_signals": ["string"],
  "culture_signals": ["string"],
  "sources": ["url"],
  "research_available": true
}
```

**CvMatch** (worker 12)

```json
{
  "matched": [{"requirement": "string", "evidence": "string", "source_chunks": ["string"]}],
  "gaps": ["string"],
  "fit_score": 0,
  "angle": "string"
}
```

**Brief** (built by a Code node in 01, sent to Writer and Reviewer): `{posting: PostingAnalysis, company: CompanyResearch summary fields, match: CvMatch, user_prefs: {language?, length?, tone?}}`.

**Draft** (20 Writer)

```json
{
  "cover_letter": "string",
  "interview_prep": {
    "likely_questions": [{"question": "string", "talking_points": ["string"]}],
    "questions_to_ask": ["string"]
  },
  "claims_used": ["string"]
}
```

**Review** (21 Reviewer)

```json
{
  "pass": true,
  "scores": {"requirement_coverage": 0, "factual_grounding": 0, "tone": 0, "length": 0},
  "issues": ["string"],
  "fabricated_claims": ["string"],
  "revision_instructions": "string"
}
```

Scores are 1–5. `pass` is true only if `fabricated_claims` is empty and every score is at least 4.

**Database tables** (`sql/init.sql`)

| Table | Columns |
| --- | --- |
| `app_sessions` | `session_id` (text, primary key), `posting_url`, `brief` (jsonb), `draft` (jsonb), `review` (jsonb), `revisions` (int), `updated_at` |
| Google Sheet `Applications` | Date, Company, Role, URL, Fit score, Review passed, Revisions, Status |

## Memory and context management

ApplyNow AI keeps three layers of memory, and every LLM step receives only the slice of context it needs.

| Layer | Storage | What it holds | Who reads it |
| --- | --- | --- | --- |
| Short-term chat memory | Postgres Chat Memory node, keyed by `sessionId`, window of 10 messages | The conversation in the current chat session | Follow-up agent in 01 |
| Session state | `app_sessions` table | The latest Brief, Draft and Review for the session | Follow-up branch, so "make it shorter" edits the right letter without re-running research |
| Long-term memory | pgvector collection `applypilot_profile` | CV chunks, project descriptions, approved past letters | CV Matcher (requirements as queries), Writer (similar past letters as style examples) |

**Writing to long-term memory:** when the user replies "approve" or "final" in a follow-up, the follow-up branch inserts the final cover letter into `applypilot_profile` with metadata `{doc_type: past_letter, company, role, date}`. Over time the Writer gets better style examples.

**Context rules:**

- Raw posting HTML never goes past the fetch step; only cleaned text, truncated to about 12,000 characters.
- Search results stay inside worker 11; only the structured `CompanyResearch` comes out.
- The Writer and Reviewer get the compact `Brief`, not the full `state`.
- Vector retrieval is top 3 chunks per requirement and top 2 past letters, so prompts stay small and cheap.
- The chat memory window is 10 messages; older turns drop off, and session state carries anything that must survive.

## Prompts

Claude Code writes the full prompts; these are the rules each one must contain. Store prompts in the node's system message, not in Code nodes.

| Step | Model | Key rules |
| --- | --- | --- |
| Planner | Cheap, temperature 0 | Use only the allowed actions. Always include `analyze_posting` first and `match_cv`. Skip `research_company` only with a stated reason. Output JSON only. |
| Posting Analyzer | Cheap, temperature 0 | Extract, don't interpret. Separate must-have from nice-to-have using the posting's own wording ("required", "must", "Voraussetzung" vs "plus", "nice to have", "wünschenswert"). Handle German and English postings. |
| Company Researcher | Cheap, temperature 0.2 | At most 6 tool calls. Prefer the company's own site and news from the last 12 months. Every claim needs a source URL. If nothing reliable is found, set `research_available` to false instead of guessing. |
| CV Matcher | Cheap, temperature 0 | Evidence must quote or closely paraphrase a retrieved chunk. If no chunk supports a requirement, it is a gap. Never infer skills the CV does not state. |
| Writer | Strong, temperature 0.6 | Use only facts from `match.matched` and `company`. Lead with the angle, cover the top 3 must-haves, mention one specific company fact. 150–350 words unless the user asked otherwise. Write in the posting's language unless the user asked otherwise. No clichés like "I am writing to apply". List every factual claim about the candidate in `claims_used`. |
| Reviewer | Strong, temperature 0 | Check each item in `claims_used` against `match.matched`; anything unsupported goes to `fabricated_claims`. Score coverage, grounding, tone, length 1–5. Write `revision_instructions` as concrete edits, not general advice. |
| Follow-up agent | Strong, temperature 0.5 | Revise the stored draft only as asked. The no-fabrication rule still applies. If the user says "approve" or "final", trigger the save to long-term memory. |

## Error handling and guardrails

Every failure should degrade to a useful answer or a clear question to the user, never a silent stop.

| Failure | Handling |
| --- | --- |
| Posting URL can't be fetched (403, login wall, LinkedIn) | Reply asking the user to paste the posting text; stop the run |
| Fetched page has under about 500 characters of text | Same as above (likely a JavaScript-rendered page) |
| Tavily error or no results | Worker 11 returns `research_available: false`; the run continues and the Writer leaves out company-specific lines |
| LLM returns invalid JSON | Structured Output Parser with auto-fix on; if it still fails, retry the node once (node setting "Retry on fail", 2 tries) |
| Reflection loop | Hard cap of 2 revisions, tracked in `iteration`; after that, return the best draft with the reviewer's open issues as warnings |
| Researcher agent loops on tools | Max iterations set on the AI Agent node (6) |
| Empty vector store | Worker 12 returns all requirements as gaps plus a warning: "Profile not loaded, run 00 Ingest Profile" |
| Google Sheets write fails | Log the error, still return the result to the user |

**Guardrails:**

- The no-fabrication rule is enforced twice: in the Writer prompt and by the Reviewer. Inventing experience in a cover letter is the worst failure this system can have.
- The agent never sends applications or emails. It only drafts; the user applies.
- Personal data (CV) stays in the local Postgres; only the chunks needed for a step go to the LLM provider.

## Build order and acceptance tests

Build in seven milestones, one per day; each one must pass its test before the next begins.

| Day | Milestone | Acceptance test |
| --- | --- | --- |
| 1 | Docker Compose up, n8n and Postgres running, LLM credential set, Chat Trigger connected to a plain AI Agent | Chat page answers a simple question |
| 2 | Posting fetch and worker 10 Posting Analyzer | 3 real postings (one German) return valid `PostingAnalysis` JSON with correct must-haves |
| 3 | 00 Ingest Profile and worker 12 CV Matcher | A query for "Python" returns CV chunks; a posting returns `CvMatch` with evidence and at least one honest gap |
| 4 | Worker 11 Company Researcher; Planner and Executor loop in 01 | A posting runs through all planned steps; `state` contains all three worker outputs; a posting from a recruiting agency skips research with a reason |
| 5 | 20 Writer and 21 Reviewer with the revision loop | A letter is produced; a test where the Writer is told to invent a skill gets caught by the Reviewer and revised |
| 6 | Follow-up branch, session state, 30 Logger | "Make it shorter" revises the stored letter without re-running research; "approve" saves it to the vector store; a row appears in the Sheet |
| 7 | README, `docs/architecture.md`, demo script, 2–3 minute video | A fresh clone plus the README gets someone else to a working demo |

If Day 5 slips, ship with one review pass and no loop, and add the loop after the demo works.

## Out of scope and stretch goals

Version 1 drafts and logs; it never applies, sends email, or scrapes behind logins.

**Out of scope for v1:** automatic submission of applications, LinkedIn scraping, a custom frontend, multi-user accounts, CV rewriting.

**Stretch goals after the demo works:**

- Run workers 11 and 12 in parallel (both depend only on step 1) by calling them as sub-workflows without waiting, then merging.
- Tailored CV bullet suggestions per posting.
- A daily Schedule Trigger that reads new postings from a saved job search and pre-scores them by fit.
- Deploy to a small VPS for a public demo link.
