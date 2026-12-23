# ApplyNow AI — Architecture Spec

Nov 5, 2026 · @Marwan Abdelhamid · updated Dec 23, 2026

This is the original spec, updated to match the app as built. Two sections stay as they were written, as a record: [Instructions for Claude Code](#instructions-for-claude-code) and [Build order and acceptance tests](#build-order-and-acceptance-tests). For a short overview, read [architecture.md](architecture.md).

## Overview

ApplyNow AI is a chat-based job application agent built in n8n: the user pastes a job posting URL (or the posting text) and gets back a fit analysis and questions about what the CV leaves out. From the CV and the answers it then makes, on request, a one-page CV and a cover letter with interview prep. The first letter is logged to a Google Sheet. Follow-up messages ("make it shorter", "more formal", "write it in German") revise the letter.

The project exists to demonstrate five agent design patterns in one small, demo-able system, first built in about one week by a first-time n8n user.

| Pattern | Where it lives in ApplyNow AI |
| --- | --- |
| Tool Use | Fetch the posting URL, web search about the company (the researcher agent decides what to search), read and write Google Sheets, read and write the stored profile |
| Plan and Execute | A Planner LLM step turns the posting into an ordered JSON plan; an Executor loop runs each step and passes earlier results into later ones |
| Orchestrator-Worker | The main workflow delegates to three worker sub-workflows (Posting Analyzer, Company Researcher, CV Matcher) and combines their outputs into one brief for the later steps |
| Reflection | A Reviewer sub-workflow scores the draft against the posting and the CV evidence, flags invented claims, and sends it back for revision (max 2 revisions) |
| Memory and Context | Short-term: Postgres chat memory per session plus a session state table. Long-term: a Postgres table with the user's CV, projects and approved past letters as whole texts |

**Inputs:** a job posting URL or pasted posting text, via the n8n chat window.

**Outputs (in chat):** fit score with matched requirements and gaps, up to 10 questions, a one-page CV (PDF and LaTeX), cover letter, 5 likely interview questions with talking points, 3 questions to ask the interviewer, and any reviewer warnings.

## Instructions for Claude Code

_The original brief, kept as written. The app has grown since: see [Workflows](#workflows)._

Claude Code should generate everything needed to run ApplyNow AI locally, and the user imports the n8n workflows through the n8n UI. n8n workflows are JSON files; the user is new to n8n, so explain each workflow in the README.

**Generate these artifacts:**

1. `docker-compose.yml` running n8n and Postgres, plus `.env.example`.
2. `sql/init.sql` creating the session state, profile and application log tables.
3. One importable workflow JSON per workflow listed in the Workflows section, in `workflows/`.
4. Sample profile data in `data/profile/` (placeholders the user replaces with his real CV and projects).
5. `README.md`: setup steps, how to import workflows, how to create credentials in the n8n UI, how to run the demo, and a pattern-by-pattern explanation.
6. `docs/architecture.md` with a Mermaid version of the system flow.

**Constraints:**

- **Match the installed n8n version.** Node type names and `typeVersion` values change between n8n releases. Before writing workflow JSON, ask the user to export one small workflow from his own n8n instance (or run `docker compose exec n8n n8n --version`) and match its node format. Expect to fix a few nodes after import; keep the JSON minimal so fixes are easy.
- **No secrets in the repo.** Credentials (LLM key, Tavily key, Google OAuth, Postgres) are created in the n8n UI and referenced by name only. `.env` is git-ignored.
- **Prefer built-in nodes** (AI Agent, Basic LLM Chain, Structured Output Parser, Postgres Chat Memory, Call n8n Workflow Tool, Execute Workflow, Loop Over Items, Switch, Code, HTTP Request, Google Sheets, Chat Trigger). Use Code nodes only for small data shaping, not business logic.
- **Every LLM step that feeds another step returns JSON** validated by a Structured Output Parser using the schemas in the Data contracts section.
- **Keep model names configurable.** Use a cheap, fast model for workers and the planner, and a stronger model for the Writer and Reviewer. Check the provider's current model list rather than hard-coding names from memory.
- Build in the milestone order at the end of this doc; each milestone must run end to end before the next starts.

## Tech stack and repo structure

Everything can run locally in Docker for €0, except LLM API usage. It also runs on [AWS EC2](deploy-ec2.md) and, as a public demo, on [Google Cloud Run](deploy-cloud-run.md).

| Component | Choice | Notes |
| --- | --- | --- |
| Orchestration | n8n Community Edition 2.46.6, self-hosted | Docker container, port 5678 |
| Database | Postgres | One database for n8n data, chat memory, session state, profile and finished CVs |
| LLM | Gemini on Vertex AI, model names configurable | Two models, set in `.env`. See [Prompts](#prompts) for which step uses which |
| Web search | Tavily | HTTP Request tool, because n8n has no Tavily node |
| CV as PDF | `cv-renderer`, a small Node.js service with LaTeX (Tectonic) | Own container, reachable only by n8n |
| Application log | Google Sheets | One sheet, one row per posting that gets a letter |
| UI | n8n Chat Trigger | Built-in hosted chat page. The public demo has its own page in `site/`, with n8n's chat widget |

```
applypilot/
├── docker-compose.yml
├── .env.example
├── README.md
├── DESIGN.md                 design rules of the website
├── .github/workflows/ci.yml
├── cv-renderer/              the PDF service
├── data/
│   ├── profile.example/      John Doe, fictional
│   └── profile/              your own copy, git-ignored
│       ├── cv.md (or cv.tex)
│       ├── projects.md
│       └── past_letters/
├── deploy/cloud/             public demo on Cloud Run
├── docs/
├── scripts/                  import, deploy, CI credentials, question score
├── site/                     the public website
├── sql/
│   ├── init.sql
│   └── migrations/
├── tests/
└── workflows/
    ├── 00_ingest_profile.json
    ├── 01_main_orchestrator.json
    ├── 10_worker_posting_analyzer.json
    ├── 11_worker_company_researcher.json
    ├── 12_worker_cv_matcher.json
    ├── 13_tool_fetch_page.json
    ├── 20_writer.json
    ├── 21_reviewer.json
    ├── 30_logger.json
    ├── 40_cv_reader.json
    ├── 41_cv_questions.json
    ├── 42_cv_tailor.json
    ├── 43_cv_file.json
    └── 44_cv_answers.json
```

## System flow

The diagram is in [architecture.md](architecture.md#system-flow).

A new posting goes through the planner and the three workers, and ends with questions about the gaps. The letter and the CV are made on request, from the CV and the saved answers. A follow-up message revises the stored letter.

## Workflows

ApplyNow AI is fourteen n8n workflows: one main orchestrator (01), one ingestion workflow (00), one that serves files (43), and eleven sub-workflows that start with a "When Executed by Another Workflow" trigger.

### 00 Ingest Profile (run manually)

Loads the user's profile into long-term memory. Run once at setup and again whenever the CV changes.

1. Manual Trigger.
2. Read the `.md` and `.tex` files in `data/profile/`, which is mounted into the n8n container. A `cv.tex` replaces `cv.md`.
3. Tag each file as `cv`, `project` or `past_letter`.
4. Store each file as one text in the `profile_docs` table. This replaces the old files but keeps letters approved in the chat.
5. Execute Workflow 40 CV Reader, which stores the CV as structured data in `cv_master`.

### 01 Main Orchestrator

The entry point and the Plan-and-Execute core.

1. **Chat Trigger** (public chat page on). Gives `sessionId` and `chatInput`.
2. **Classify input** (Code node): `approve`, `tailor_cv` or `write_letter` if that is the whole message, `new_posting_url` if it contains a URL, `new_posting_text` if it is longer than 400 characters, otherwise `follow_up`. While questions are open, a message that answers them becomes `cv_answers`.
3. **Switch** on that type. In the public demo, a daily message cap comes first, and `approve` stores nothing.
4. **Follow-up branch:** a guardrail checks the message, then the session is loaded from `app_sessions` (Postgres). An AI Agent with Postgres Chat Memory (window of 10 messages) answers the question or turns the request into instructions for the Writer. It never writes the letter itself.
5. **New posting branch:** 13 Fetch Page downloads the posting (URL case) and turns it into text, cut at 12,000 characters. A guardrail checks the text for instructions aimed at the AI.
6. **Planner** (Basic LLM Chain plus Structured Output Parser): returns a `Plan` (see Data contracts).
7. **Executor loop:** Split Out the plan steps, then Loop Over Items. A Switch on `step.action` routes each step to Execute Workflow for the matching worker. Each step gets only what it needs from earlier results, and a Code node collects all results at the end (see [n8n-notes.md](n8n-notes.md)). If the analyzer finds no requirements or responsibilities, the run stops: the text isn't a posting.
8. **Synthesize:** a Code node builds a compact `Brief` from `state` (posting requirements, company summary, matched evidence, gaps). Raw HTML and search results are dropped here.
9. **Questions:** save the Brief, which clears the old answers and letter, Execute Workflow 41 CV Questions, save the questions, and reply with the fit and the questions. Execute Workflow 44 CV Answers reads the answers and saves them. The steps below run when the user asks for a letter; "Tailor my CV" runs Execute Workflow 42 CV Tailor from the same answers. Both wait while questions are open.
10. **Write and review loop:** Execute Workflow 20 Writer, then Execute Workflow 21 Reviewer. An IF node checks `review.pass`. On fail with `iteration < 2`, call the Writer again with `revision_instructions`. Otherwise continue and attach any open issues as warnings.
11. **Save:** update the letter in `app_sessions`; for the first letter, Execute Workflow 30 Logger.
12. **Respond** to the chat with the formatted output.

### 10 Worker: Posting Analyzer

Input: posting text. One Basic LLM Chain plus Structured Output Parser returns a `PostingAnalysis`. No tools.

### 11 Worker: Company Researcher

Input: company name, role title, posting text. This is the clearest Tool Use example: an **AI Agent** node with two tools, `web_search` (Tavily) and `fetch_page` (13 Fetch Page), and a cap of 6 rounds. The agent decides what to search (products, recent news, tech stack signals, culture) and returns a `CompanyResearch`. Code keeps only sources and news whose URLs the tools really returned, and drops the research if no source is left or the company isn't named in the results.

### 12 Worker: CV Matcher

Input: `PostingAnalysis`. Load the whole CV and projects from `profile_docs`. One LLM Chain returns the supported requirements with exact quotes, and an angle for the letter. Code then drops every quote that isn't word for word in the profile, lists the rest as gaps and computes the 0–100 fit score. Required items count double.

### 13 Tool: Fetch Page

Input: a URL. Downloads the page and returns its text. Private and local addresses are refused. Used by 01 and by the researcher agent.

### 20 Writer

Input: `Brief`, optional `revision_instructions`, optional user preferences from the chat (language, length, tone). Also loads 2 past letters, approved ones first and newest first, as style examples. Returns a `Draft`.

### 21 Reviewer (Reflection)

Input: `Draft` and `Brief`. One LLM Chain at temperature 0 lists every claim and scores the draft. It checks requirement coverage, factual grounding against CV evidence, tone, length, and language. Any claim not backed by `CvMatch.matched` evidence or a confirmed answer gets a second look in the whole CV and projects, and is cleared only if code finds the supporting quote there. Everything else goes into `fabricated_claims`. Code sets the grounding score and `pass`, never the model.

### 30 Logger

Appends one row to the Google Sheet: date, company, role, URL, fit score, review passed (yes/no), number of revisions, status (`Drafted`), session. If the Sheet can't be written, it returns `logged: false`. The user updates status by hand later (Applied, Interview, Rejected, Offer).

### 40 CV Reader

Input: the CV and projects as text. The model copies the CV into fields. Code removes every value that isn't word for word in the CV, numbers the jobs and bullets, and stores the result in `cv_master`. A CV without a name or a job is refused, and the stored one stays.

### 41 CV Questions

Input: the posting, the `CvMatch` and the structured CV. One model call goes through every requirement and keyword, and either quotes the CV or writes a yes-or-no question. Code checks quotes, names and numbers, and asks the model once more if something is wrong. Returns at most 10 questions.

### 42 CV Tailor

Input: the posting, the match, the structured CV and the saved answers. The model chooses, orders and words the lines. Code checks every line, and a second model call judges the changed ones. A line that fails goes back to the CV's own wording. `cv-renderer` then fits the CV on one page, and its text is read back before the file is stored in `cv_files`.

### 43 CV File

A webhook that serves a finished PDF or LaTeX file by its random ID, for 24 hours.

### 44 CV Answers

Input: the open questions and the user's message. Returns yes or no for each question, with a description only if it is word for word in the message. Every usable yes becomes a quote for the letter, and whatever stays open remains a gap.

## Data contracts

Every handoff between components is one of these JSON shapes; model output is checked by a Structured Output Parser. Fields marked `?` are optional.

**Plan** (Planner → Executor). `action` is a closed set, so the Executor's Switch can route it.

```json
{
  "steps": [
    {"id": 1, "action": "analyze_posting", "depends_on": [], "reason": "string"},
    {"id": 2, "action": "research_company", "depends_on": [1], "reason": "string"},
    {"id": 3, "action": "match_cv", "depends_on": [1], "reason": "string"}
  ],
  "skipped": [{"action": "research_company", "reason": "string"}],
  "notes": "string?"
}
```

Allowed actions: `analyze_posting`, `research_company`, `match_cv`. The Planner may skip `research_company` (for example, when the company is anonymous or a recruiting agency) and must say why in `skipped`.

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
  "matched": [{"requirement": "string", "priority": "required | preferred", "quotes": ["string"], "evidence": "string"}],
  "gaps": ["string"],
  "fit_score": 0,
  "angle": "string"
}
```

`evidence` is the quotes joined into one text. An empty profile also gives a `warning`.

**Brief** (built by a Code node in 01, sent to Writer and Reviewer): `{posting: PostingAnalysis, company: CompanyResearch summary fields, match: CvMatch, user_prefs: {language?, length?, tone?}, answers?: {confirmed: [{requirement, quote}], gaps: [string]}}`. `answers` is added once 44 has read the answers.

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
| `app_sessions` | `session_id` (text, primary key), `posting_url`, `brief` (jsonb), `draft` (jsonb), `review` (jsonb), `revisions` (int), `review_history` (jsonb), `cv` (jsonb: questions and answers), `approved_at`, `updated_at` |
| `profile_docs` | `id`, `doc_type` (`cv`, `project` or `past_letter`), `source`, `title`, `session_id`, `content`, `created_at` |
| `cv_master` | `id` (always 1), `content` (jsonb), `updated_at` |
| `cv_files` | `id` (uuid), `session_id`, `pdf`, `tex`, `created_at` |
| `demo_messages` | `id`, `session_id`, `at` |
| `app_chat_histories` | Created by the Postgres Chat Memory node |
| Google Sheet `Applications` | Date, Company, Role, URL, Fit score, Review passed, Revisions, Status, Session |

## Memory and context management

ApplyNow AI keeps three layers of memory, and every LLM step receives only the slice of context it needs.

| Layer | Storage | What it holds | Who reads it |
| --- | --- | --- | --- |
| Short-term chat memory | Postgres Chat Memory node, keyed by `sessionId`, window of 10 messages | The conversation in the current chat session | Follow-up agent in 01 |
| Session state | `app_sessions` table | The latest Brief, questions, answers, Draft and Review for the session | Follow-up branch, so "make it shorter" edits the right letter without re-running research |
| Long-term memory | `profile_docs` and `cv_master` tables | CV, projects, past letters, and the CV as structured data | CV Matcher and Reviewer (CV and projects), Writer (past letters as style examples), CV Questions and CV Tailor (structured CV) |

**Writing to long-term memory:** when the user replies "approve" or "final" as the whole message, 01 inserts the cover letter into `profile_docs` as a past letter, unless the Reviewer still flags an invented claim. Over time the Writer gets better style examples.

**Context rules:**

- Raw posting HTML never goes past the fetch step; only cleaned text, truncated to about 12,000 characters.
- Search results stay inside worker 11; only the structured `CompanyResearch` comes out.
- The Writer and Reviewer get the compact `Brief`, not the full `state`.
- The CV and projects are given to the model whole. They are a few thousand characters, so search would only risk missing evidence.
- The chat memory window is 10 messages; older turns drop off, and session state carries anything that must survive.

## Prompts

These are the key rules of each prompt. The full text is in the node's system message in each workflow.

| Step | Model | Key rules |
| --- | --- | --- |
| Planner | Cheap, temperature 0 | Use only the allowed actions. Always include `analyze_posting` first and `match_cv`. Skip `research_company` only with a stated reason. Output JSON only. |
| Posting Analyzer | Cheap, temperature 0 | Extract, don't interpret. Separate must-have from nice-to-have using the posting's own wording ("required", "must", "Voraussetzung" vs "plus", "nice to have", "wünschenswert"). Handle German and English postings. |
| Company Researcher | Cheap, temperature 0 | At most 6 tool calls. News from the last 12 months. Only facts from the tool results, with every URL listed. If nothing reliable is found, set `research_available` to false instead of guessing. |
| CV Matcher | Strong, temperature 0 | Evidence must quote the profile exactly. If nothing supports a requirement, it is a gap. Never infer skills the CV does not state. |
| CV Reader | Strong, temperature 0 | Copy every value character for character. Never write anything new. |
| CV Questions | Strong, temperature 0 | One yes-or-no question for each thing the CV doesn't prove. Quote the CV for everything it does. |
| CV Answers | Cheap, temperature 0 | Yes, no or unclear for each question. Descriptions only in the user's own words. |
| CV Tailor | Strong, temperature 0, for the writer and the judge | Choose, order and word the lines. Never say more than the source. |
| Writer | Strong, temperature 0.6 | Use only facts from `match.matched`, `answers.confirmed` and `company`. Lead with the strongest quoted result, cover required matches first, use one specific fact about the role or company. 150–350 words unless the user asked otherwise. Write in the posting's language unless the user asked otherwise. No clichés like "I am writing to apply". List every factual claim about the candidate in `claims_used`. |
| Reviewer | Strong, temperature 0 | List every claim in the draft, ignoring `claims_used`, and check it against `match.matched` and `answers.confirmed`; anything unsupported goes to `fabricated_claims`. Score coverage, grounding, tone, length 1–5. Write `revision_instructions` as concrete edits, not general advice. |
| Follow-up agent | Strong, temperature 0.5 | Answer from the stored result, or give the Writer one clear instruction. Never write the letter itself. List new facts from the chat separately, so they stay out of the letter. |

## Error handling and guardrails

Every failure should degrade to a useful answer or a clear question to the user, never a silent stop.

| Failure | Handling |
| --- | --- |
| Posting URL can't be fetched (403, login wall, LinkedIn) | Reply asking the user to paste the posting text; stop the run |
| Fetched page has under about 500 characters of text | Same as above (likely a JavaScript-rendered page) |
| Tavily error or no results | Worker 11 returns `research_available: false`; the run continues and the Writer leaves out company-specific lines |
| LLM returns invalid JSON | Structured Output Parser with auto-fix on. Most model steps also use "Retry on fail" with 2 tries |
| Reflection loop | Hard cap of 2 revisions, tracked in `iteration`; after that, return the last draft with the reviewer's open issues as warnings |
| Researcher agent loops on tools | Max iterations set on the AI Agent node (6) |
| Empty profile | Worker 12 returns all requirements as gaps plus a warning: "Profile not loaded, run 00 Ingest Profile" |
| Google Sheets write fails | Log the error, still return the result to the user |
| The questions can't be made | The fit still goes out; the next request for a CV or a letter asks them |
| The PDF can't be made, or doesn't fit on one page | The reply says so and gives no file |

**Guardrails:**

- The no-fabrication rule is enforced twice: in the Writer prompt and by the Reviewer. Inventing experience in a cover letter is the worst failure this system can have.
- The agent never sends applications or emails. It only drafts; the user applies.
- Postings and chat messages are checked for instructions aimed at the AI.
- Personal data (CV) stays in your own Postgres; the steps that need it send the CV and projects to the LLM provider.

## Build order and acceptance tests

_The original plan, kept as written. All milestones are built except the video. The CV feature came later: see the [finished plans](archive/plans/README.md)._

Build in seven milestones, one per day; each one must pass its test before the next begins.

| Day | Milestone | Acceptance test |
| --- | --- | --- |
| 1 | Docker Compose up, n8n and Postgres running, LLM credential set, Chat Trigger connected to a plain AI Agent | Chat page answers a simple question |
| 2 | Posting fetch and worker 10 Posting Analyzer | 3 real postings (one German) return valid `PostingAnalysis` JSON with correct must-haves |
| 3 | 00 Ingest Profile and worker 12 CV Matcher | The profile is stored whole; a posting returns `CvMatch` with evidence and at least one honest gap |
| 4 | Worker 11 Company Researcher; Planner and Executor loop in 01 | A posting runs through all planned steps; `state` contains all three worker outputs; a posting from a recruiting agency skips research with a reason |
| 5 | 20 Writer and 21 Reviewer with the revision loop | A letter is produced; a test where the Writer is told to invent a skill gets caught by the Reviewer and revised |
| 6 | Follow-up branch, session state, 30 Logger | "Make it shorter" revises the stored letter without re-running research; "approve" saves it to `profile_docs`; a row appears in the Sheet |
| 7 | README, `docs/architecture.md`, demo script, 2–3 minute video | A fresh clone plus the README gets someone else to a working demo |

If Day 5 slips, ship with one review pass and no loop, and add the loop after the demo works.

## Out of scope and stretch goals

Version 1 drafts and logs; it never applies, sends email, or scrapes behind logins.

**Out of scope for v1:** automatic submission of applications, LinkedIn scraping, a custom frontend, multi-user accounts, CV rewriting. A website for the public demo and the tailored CV were added later.

**Done since then:** a one-page CV per posting, a deployment on a server, and a public demo setup.

**Still ideas:**

- Run workers 11 and 12 in parallel (both depend only on step 1) by calling them as sub-workflows without waiting, then merging.
- A daily Schedule Trigger that reads new postings from a saved job search and pre-scores them by fit.
- Make the PDF in the public demo too, with `cv-renderer` on Cloud Run.
