# Tailored CV Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a job posting is analysed, ApplyNow AI asks about any skills missing from the CV (or skips the questions when nothing is missing), then produces a one-page PDF CV tailored to that posting, using only facts from the CV and the user's answers.

**Architecture:** Gemini chooses and words the bullets. Code owns everything that must not go wrong: names, employers, dates, the fact checks, the layout and the page count. Two new n8n workflows do the thinking, and a small separate service turns the result into LaTeX, then a PDF.

**Tech Stack:** n8n 2.46.6, Gemini on Vertex AI, Postgres, Node.js 22 (no npm packages), Tectonic 0.17.0 (LaTeX), poppler-utils, Docker, Cloud Run.

**Spec:** Parts 1 to 3 of this file. The tasks are in Part 4.

**Status:** built in December 2026, except the PDF service on Cloud Run (Task 6), which is still open. Later plans replaced the question step (Task 3) and the order of the chat. Archived: see [README.md](README.md).

---

## Part 1: What recruiters say, and what we do about it

Read on 22 December 2026. Most hiring advice online comes from companies that sell CV tools, so the last column says how far to trust each point. "Search summary only" means the page itself refused to load, so we saw only a search engine's summary of it.

| # | What the source says | Rule for the feature | Trust |
|---|---|---|---|
| R1 | Recruiters spent about 7.4 seconds on a first look (Ladders, 2018). Simple layouts, clear headings, bold job titles and bullets did well. Clutter, little white space, several columns and long sentences did badly. [HR Dive][hrdive] | One column, bold job titles, clear headings, short bullets. The most relevant bullet comes first in each job. | Medium: a real study, but old, and read through a news report because the original PDF is gone |
| R2 | The first look goes to name, current and previous title, company, dates and education. [World Economic Forum][wef] | These facts are always visible, and are copied from the CV by code, never written by AI. | Low to medium: 2012 study, search summary only |
| R3 | The application system (ATS) mostly stores and searches CVs. Fast rejections usually come from screening questions or missing minimum requirements. [Huntr][huntr], [Zety][zety] | Never promise to "beat the ATS". Show missing requirements honestly. | Medium: three recruiter interviews (Huntr), plus a vendor article (Zety, search summary only) |
| R4 | Exact word-for-word repetition isn't needed, and stuffing keywords can hurt. [Built In][builtin] | Use the posting's wording only where the CV or an answer supports it. Put a keyword where it was used, and don't repeat it for effect. | Medium: expert opinion |
| R5 | 49% of hiring managers named heavily AI-generated applications as a red flag, and 42% named vague descriptions of past work. [CPA Practice Advisor on Resume Genius, 2026][cpa] | Keep the candidate's own wording where it already works. Never copy sentences from the posting. | Medium: vendor survey of 1,500 US hiring managers |
| R6 | 55% of employers in one 2026 survey had seen applicants claim skills they don't have. [Fast Company on Greenhouse][greenhouse] | Every line must trace to the CV or to an answer. No answer means no claim. | Low: vendor survey, search summary only |
| R7 | Recruiters dislike clichés such as "go-getter", "synergy" and "think outside the box". [CBS on CareerBuilder][cbs] | A banned-phrase list, checked by code. | Medium: 2014 survey of over 2,000 hiring managers |
| R8 | 3 to 5 bullets for most jobs, 5 or 6 for the closest one, 1 or 2 for old or unrelated ones. [Simplify, 11,819 jobs][simplify] University guides say [2 to 4][cornell] or [2 to 5][northwestern]. | At most 5 bullets for the most relevant job, 4 for the others, and at least 1. | Good: several sources agree. Simplify's data covers only its own users |
| R9 | A bullet is one or two lines, starts with an action verb, and has no "I". [Pitzer][pitzer] Action, task, result, with numerals. [Northwestern][northwestern] | At most 200 characters per bullet, which is two lines in our layout. A result is included only if the source has one. | Good |
| R10 | PDF text must be readable by software: one column, no icons, and no joined letters such as "ff". Check it with `pdftotext`. [ATS Verification][atsv] | Fixed template, plus an automatic text check on every PDF. | Good: we reproduced the joined-letter problem ourselves (Part 3) |
| R11 | Standard section names, no tables, no headers or footers. [Workable][workable] | Summary, Experience, Projects, Skills, Education, Certifications, Languages. | Good |

**One page: your choice, with one warning.** University guides call one page ideal. But in a 2018 simulation with 482 hiring professionals, two-page CVs were picked 2.3 times as often, and 72% of the time for mid-level jobs ([CNBC on ResumeGo][cnbc], a company that sells CV writing). The plan keeps your one-page rule. It also tells the user exactly what was left out, so nothing disappears silently.

### Layout values

The sources give ranges, not one official spacing. "Our pick" marks a value we chose inside or alongside those ranges.

| Setting | Level 1 (first try) | Level 2 | Level 3 | Level 4 (tightest) | Basis |
|---|---|---|---|---|---|
| Margins, all sides | 0.75 in | 0.7 in | 0.6 in | 0.5 in | [Northwestern][northwestern]: 0.75 ideal. Four guides: never under 0.5 |
| Body text | 11 pt | 10.5 pt | 10.5 pt | 10 pt | [BU][bu]: 11 to 12. [Cornell][cornell]: at least 10.5. Pitzer and Northwestern: 10 to 12 |
| Line spacing | 1.15 | 1.1 | 1.08 | 1.05 | Guides say "single"; exact values are our pick |
| Space before a section heading | 12 pt | 10 pt | 8 pt | 6 pt | Guides say one blank line; Level 1 matches it |
| Space after a section heading | 4 pt | 4 pt | 3 pt | 3 pt | Our pick |
| Space between jobs | 8 pt | 6 pt | 5 pt | 4 pt | Our pick: smaller than between sections |
| Space between bullets | 3 pt | 2 pt | 1.5 pt | 1 pt | Our pick |

The same at every level: name 18 pt bold (guides: 14 to 24), section headings 12 pt bold with a thin line, left-aligned text, dates on the right as "March 2023 – present", black text, A4, and the TeX Gyre Heros font (looks like Helvetica).

**Section order:** Summary, Experience, Projects (only if relevant), Skills, Education, Certifications, Languages. With less than one year of experience, Education moves above Experience.

### The checklist

Every rule for the tailored CV, in one place. Part 4 refers to items by number (C1 to C46).

**How it is used**
1. **Before the CV is written,** the model goes through all 46 items against the stored CV, the posting and the answers, and corrects the content. It returns one result per item: `ok`, `changed` (with what it changed) or `not_applicable`. For items owned by code, such as margins, it only makes sure its content doesn't get in the way.
2. **Code then checks every item marked Code.** A second model call checks every item marked Model, looking only at lines that differ from the stored CV.
3. **A failed item gets one action:**
   - **Fix:** code corrects it.
   - **Fall back:** the line returns to its original CV wording. A line based on an answer has no original, so it is dropped and its skill goes to Skills (Part 3).
   - **Drop:** the line or skill is removed.

"Line" means the summary or a bullet. Original CV wording is always accepted, even if it breaks a wording item, because the app doesn't force a rewrite of the candidate's own words. In the Test column, "T4" means the Task 4 tests, where the matching test carries the item's number.

**Content**

| # | Check | Who | If it fails | Test |
|---|---|---|---|---|
| C1 | Every requirement (required and preferred) and every keyword is covered, asked about, or listed as a gap | Code | Fix: add it to the questions or gaps | T3 |
| C2 | Questions are skipped only when nothing is missing (Part 2, step 2) | Code | Fix: ask the questions | T3, T5 |
| C3 | In each job, the most relevant bullet comes first (R1) | Code, using the model's relevance scores | Fix: sort them | T4 |
| C4 | At most 5 bullets for the most relevant job, 4 for each other job, at least 1 for every job (R8) | Code | Drop the least relevant extra bullets. Fix: restore the best original bullet if a job has none | T4 |
| C5 | Projects appear only if they support a requirement or keyword | Model | Drop the project | T4 |
| C6 | A supported keyword sits where the skill was used (R4) | Model | Fall back | T4 |
| C7 | A skill from an answer appears in at most one bullet, plus once in Skills (R4) | Code | Drop the extra mention | T4 |
| C8 | Answer "no" or no answer: the skill stays off the CV and is listed as a gap | Code | Drop the skill | T4 |
| C9 | "Yes" without a description: Skills section only | Code | Drop the bullet, keep the skill in Skills | T4 |
| C10 | "Yes" with a description naming a job or project in the CV: a bullet under that job or project | Code | Fix: move it there | T4 |
| C11 | "Yes" with a description naming no job or project: Skills only, and the reply says why | Code | Drop the bullet, keep the skill in Skills | T4 |
| C12 | The CV is in the same language as the original | Model | Fall back | T4 |
| C13 | The reply lists every remaining gap and never promises to beat an ATS (R3) | Code, from a fixed reply template | Fix: add the missing gap | T4 |

**Wording**

| # | Check | Who | If it fails | Test |
|---|---|---|---|---|
| C14 | A bullet starts with a plain action verb (R9) | Model | Fall back | T4 |
| C15 | A bullet says what was done and with what, plus the result if the source has one (R9) | Model | Fall back | T4 |
| C16 | A bullet has at most 200 characters, about two lines (R9) | Code | Fall back | T4 |
| C17 | No "I" or "my" (R9). "I/O" is allowed | Code | Fall back | T4 |
| C18 | No banned phrase (R7): `go-getter, synergy, think outside the box, best of breed, results-driven, team player, detail-oriented, self-starter, dynamic, passionate, proven track record, leverage, spearheaded, cutting-edge` | Code | Fall back | T4 |
| C19 | Plain words that a recruiter outside the field can follow, with no jargon beyond the posting's own keywords | Model | Fall back | T4 |
| C20 | The candidate's wording is kept unless a change makes a match clearer (R5) | Model | Fall back | T4 |
| C21 | No 8 words in a row are copied from the posting, unless the source has them too (R5) | Code | Fall back | T4 |

**Facts**

| # | Check | Who | If it fails | Test |
|---|---|---|---|---|
| C22 | Name, contact details, job titles, employers, dates, education, certifications and languages match the stored CV exactly (R2). C39 may change only how a date is written | Code | Fix: copy them from the stored CV | T4 |
| C23 | Every line has a source: a CV or project bullet, the original summary, or an answer (R6) | Code | Fall back | T4 |
| C24 | Every number in a line appears in its sources | Code | Fall back | T4 |
| C25 | A line says no more than its sources. The posting's word is used only for the same thing: Docker is not Kubernetes (R4, R6) | Model | Fall back | T4 |
| C26 | Every skill in Skills is in the stored CV or has a "yes" (R6) | Code | Drop the skill | T4 |
| C27 | A description is used only if it appears word for word in the user's message, up to 300 characters | Code | Fix: cut it at 300. Drop it if it isn't in the message | T4 |
| C28 | The stored CV and the profile files are unchanged | Code, which only reads them | Fix: nothing is written back | T4 |

**Length of the Skills section (decided 22 December 2026).** The model scores every skill from 0 to 100 for the job. Above 15 skills, code removes the lowest scores first. If the CV still doesn't fit on one page at the tightest spacing, skills scoring under 20 go before any bullet. These always stay, even above 15: skills the posting names, a new "yes", and skills used in a bullet that is still on the CV. The reply gives the number removed and the five highest-scoring ones. The stored CV keeps them all.

**Layout.** Code sets these values in the LaTeX template, so "Fix" means the template value wins over anything else. Values are for levels 1 / 2 / 3 / 4.

| # | Check | Who | If it fails | Test |
|---|---|---|---|---|
| C29 | Margins on all sides: 0.75 / 0.7 / 0.6 / 0.5 in | Code | Fix | T1 |
| C30 | Body text: 11 / 10.5 / 10.5 / 10 pt | Code | Fix | T1 |
| C31 | Line spacing: 1.15 / 1.1 / 1.08 / 1.05 | Code | Fix | T1 |
| C32 | Space before a section heading: 12 / 10 / 8 / 6 pt | Code | Fix | T1 |
| C33 | Space after a section heading: 4 / 4 / 3 / 3 pt | Code | Fix | T1 |
| C34 | Space between jobs: 8 / 6 / 5 / 4 pt | Code | Fix | T1 |
| C35 | Space between bullets: 3 / 2 / 1.5 / 1 pt | Code | Fix | T1 |
| C36 | Name 18 pt bold. Section headings and job titles bold (R1), headings 12 pt with a thin line | Code | Fix | T1 |
| C37 | A4, one column, left-aligned, black text. No tables, icons, page headers or footers (R1, R10, R11) | Code | Fix | T1 |
| C38 | TeX Gyre Heros font with joined letters off (R10) | Code | Fix | T1 |
| C39 | Dates on the right, written like "March 2023 – present" | Code | Fix: reformat. Keep the original text if it can't be read as a date | T1 |
| C40 | Standard section names, in this order: Summary, Experience, Projects, Skills, Education, Certifications, Languages (R11). Empty sections are left out | Code | Fix | T1 |
| C41 | With less than one year of experience, Education comes before Experience | Code, from the job dates | Fix | T1 |

**Page fit**

| # | Check | Who | If it fails | Test |
|---|---|---|---|---|
| C42 | The PDF is one page | Code | Fix: try levels 1 to 4 in order | T1 |
| C43 | If level 4 is still too long, only the least relevant bullets go, one at a time, and every job keeps one | Code | Drop the least relevant bullet | T1 |
| C44 | Text is never under 10 pt and margins never under 0.5 in. If it still doesn't fit, there is no PDF and the reply names what to shorten | Code | Drop the PDF, with status `too_long` | T1, T4 |
| C45 | The text read back from the PDF has the name, every employer and every kept bullet, with no joined letters (R10) | Code | Fix: render once more. If it fails again, there is no PDF and the status is `failed` | T1, T4 |
| C46 | The reply lists everything that was left out to fit the page | Code | Fix: add the missing entry | T4 |

---

## Part 2: How it works for the user

1. **They paste a posting.** The normal run happens. The reply now ends with: `Reply "Tailor my CV" to get a one-page CV for this job.`
2. **They reply `Tailor my CV`.** The app compares every required and preferred requirement, and every keyword, with the whole CV. What happens next depends on one check:

   - **Nothing is missing:** no questions. The app tailors the CV straight away, and this first reply has the PDF link (step 4).
   - **Even one requirement or keyword is missing:** the app asks. It replies with what is covered and numbered questions about what isn't, required ones first:

   > **Already in your CV (6 of 9):** Python, PostgreSQL, REST APIs, …
   >
   > **I have 3 questions. Have you worked with:**
   > 1. Kubernetes (required)
   > 2. Kafka (preferred)
   > 3. Terraform (preferred)
   >
   > Answer like this: `1 no, 2 yes: used it at Cargoline to send tracking events, 3 yes`. The description is optional. Reply `none` if you have none of them.

3. **They answer.** Each answer has one effect:

   | Answer | What happens |
   |---|---|
   | No, or not answered | The skill stays off the CV and is listed as a gap |
   | Yes, without a description | Added to the Skills section only. No story is invented |
   | Yes, with a description that names a job or project in the CV | A bullet under that job or project, saying only what the description says |
   | Yes, with a description that names no job or project | Added to the Skills section, and the reply says why. The app never guesses where it happened |

4. **They get the CV,** either right after step 2 or after their answers. The reply has links to the PDF and the LaTeX file, requirement coverage before and after, what changed and why, what was left out to fit one page, and the remaining gaps.

Requirements that a skill answer can't settle, such as years of experience, a degree or a work permit, are listed as gaps and not asked about. They don't count as missing in step 2, so a CV whose only gap is a degree skips the questions, and the reply still lists that gap.

**The original CV never changes.** The tailored CV is a new file in the same language as the original.

**Your LaTeX or Docs point:** the output is LaTeX, compiled to PDF. The input can be `cv.md` (as today) or `cv.tex`. Word and Google Docs upload belongs to the later "visitors upload their own CV" step.

---

## Part 3: Main decisions

- **Gemini returns bullets with source IDs, never a whole CV.** Code copies the name, contact details, job titles, employers, dates and education from the stored CV, so those can't be altered.
- **A failed check has a safe fallback.** A bullet that fails goes back to its original CV wording. A new bullet that fails is dropped, and its skill goes to the Skills section. The checklist in Part 1 says which action applies to each rule.
- **Fitting one page is done by code.** Try levels 1 to 4. If it still doesn't fit, return to level 4 and remove the least relevant bullet, one at a time.
- **Skipping the questions is decided by code, not the model.** Workflow 41 skips them only when its list of missing items is empty. When in doubt, it asks.
- **LaTeX runs in its own container, `cv-renderer`.** The n8n image has no LaTeX. On Cloud Run it runs beside n8n in the same service, so it isn't reachable from the internet and also scales to zero.
- **Feasibility was tested on 22 December 2026** on this laptop with Tectonic 0.17.0: a compile took about 0.5 seconds once its files were cached, but 75 seconds the first time, so the image must include them. `Ligatures=NoCommon` as a default setting still joined "ff" in "office". Setting it directly on the named font fixed it. Not tested: the container, Linux, Cloud Run, and a full CV.

### Not included

Uploads, a photo, cover letter changes based on the new answers, saving answers for the next posting, translating the CV, and a two-page option.

---

## Part 4: Tasks

### Global Constraints

- The CV is one A4 page. Body text is never under 10 pt and margins are never under 0.5 in.
- Every statement traces to the stored CV, `projects.md` or an answer in this session. Without a description, a skill goes only in the Skills section.
- Numbers in a bullet must appear in that bullet's sources.
- Original profile files are read-only.
- Credentials keep their names: `ApplyPilot Postgres`, `ApplyPilot Vertex`. No new secrets.
- The Google Cloud project ID is never published. No link to the source code in the website or chat.
- Model names come from `APPLYPILOT_MODEL_CHEAP` and `APPLYPILOT_MODEL_STRONG`.
- The user runs Google Cloud console and billing steps (marked 👤).
- Work on the branch `tailored-cv`. A push to `main` starts the full tests and a deploy.

### Review Focus

1. A long answer (over 400 characters) or one containing a link must be read as an answer, not as a new posting. *(Task 5)*
2. A CV with `C#`, `R&D`, `100%`, `_`, `~` or `\input{…}` must print those characters and run no LaTeX command. *(Task 1)*
3. A new posting in the same chat must not reuse the previous posting's questions. *(Task 5)*
4. "I read about Kafka once" must not become "Built Kafka pipelines". *(Task 4)*
5. A CV too long for one page even with minimum content must give a clear message, never a two-page PDF or tiny text. *(Task 1)*

### Files

| File | Job |
|---|---|
| `cv-renderer/template.js` | CV data to LaTeX text, with escaping and the four levels |
| `cv-renderer/fit.js` | The one-page loop |
| `cv-renderer/server.js`, `cv-renderer/Dockerfile` | HTTP service and its image |
| `workflows/40_cv_reader.json` | CV file to structured data, checked word for word |
| `workflows/41_cv_questions.json` | Coverage and questions. Calls workflow 42 directly when nothing is missing |
| `workflows/42_cv_tailor.json` | Answers (or none) to a tailored, checked, rendered CV |
| `workflows/43_cv_file.json` | Download link |
| `sql/migrations/001_tailored_cv.sql` | Database changes for existing installs (also added to `sql/init.sql`) |
| `workflows/00_…`, `01_…` | Call the new workflows |

### Shared data shapes

```js
// MasterCv: stored once per ingest. Code assigns the IDs.
{ name, headline, contact: [string], summary,
  experience: [{ id: 'exp1', title, employer, location, start, end, bullets: [{ id: 'exp1.b1', text }] }],
  projects:   [{ id: 'prj1', name, context, bullets: [{ id: 'prj1.b1', text }] }],
  skills:     [{ group, items: [string] }],
  education: [string], certifications: [string], languages: [string] }

// Question
{ n: 1, skill: 'Kubernetes', requirement: string, priority: 'required' | 'preferred' }

// Answer. description is '' when none was given.
{ n: 1, skill, has: boolean, description: string }

// RenderCv: MasterCv, but every experience and project bullet is
{ id, text, relevance: 0-100, sources: [string] }   // sources: bullet IDs or 'answer:<n>'

// ChecklistResult: one per checklist item, C1 to C46
{ item: 1, result: 'pass' | 'fixed' | 'fell_back' | 'dropped' | 'not_applicable', note: string }
```

---

### Task 1: The PDF service

**Files:** Create `cv-renderer/{template.js,fit.js,server.js,Dockerfile}`, `tests/fixtures/cv/john_render.json` (John Doe as `RenderCv`). Modify `docker-compose.yml`. Test: `tests/static/cv_template.test.js` (offline), `tests/cv_renderer.test.js` (needs Docker).

**Interfaces:**
- Produces: `escapeTex(text: string): string`, `toTex(cv: RenderCv, level: 1|2|3|4): string`
- Produces: `fitOnePage(cv, compile): Promise<{ fits, level, dropped: string[], tex, pdf }>`, where `compile(tex)` resolves to `{ pdf: Buffer, pages: number }`
- Produces: `POST /render` with a `RenderCv`, returning `{ fits, level, dropped, pages, tex, pdf_base64, text }`; `GET /health` returns 200. Port 8080. In Compose: `http://cv-renderer:8080`, with no published port.

- [ ] **Step 1: Write the failing offline tests**
  - `escapeTex('C# R&D 100% a_b ~ $5 {x} ^ \\input{/etc/passwd}')` contains `C\#`, `R\&D`, `100\%`, `a\_b`, `\textasciitilde{}` and `\textbackslash{}input\{`, and no unescaped `\input`.
  - `toTex(john, level)` contains the right value for each level for every setting in C29 to C35.
  - `toTex` at every level sets the C36 sizes and bold text, the C37 page setup with no table, icon, header or footer commands, and the C38 font line. *(C36, C37, C38)*
  - A job from `03/2023` prints as `March 2023`, and `Spring 2023` stays as written. *(C39)*
  - Sections come out in the C40 order, and a CV without projects has no Projects heading. *(C40)*
  - A CV with 6 months of experience puts Education before Experience. One with 5 years doesn't. *(C41)*
  - `fitOnePage` with a fake `compile` that returns 2 pages at levels 1 and 2, then 1 page: `level === 3`, `dropped` is empty. *(C42)*
  - With a fake that needs two bullets removed: `level === 4`, and `dropped` holds the two lowest `relevance` IDs, lowest first. *(C43)*
  - With a fake that always returns 2 pages: `fits === false`, `pdf === null`, and every job still has one bullet. *(C43, C44)*
- [ ] **Step 2:** Run `node --test tests/static/cv_template.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Write `template.js` and `fit.js`.** Values from checklist items C29 to C41. Set the font with `\setmainfont{texgyreheros}[Extension=.otf, UprightFont=*-regular, BoldFont=*-bold, Ligatures=NoCommon]`. Ties in relevance drop the later bullet first. Projects may drop to zero bullets, which removes that project. Jobs keep at least one.
- [ ] **Step 4:** Run Step 2 again. Expected: PASS.
- [ ] **Step 5: Write `server.js` and the `Dockerfile`.** Tectonic 0.17.0 from its release page with a checked SHA-256, for amd64 and arm64. Compile a sample during the build to fill the cache. At run time use `tectonic --untrusted --only-cached`, a new temp folder per request, a 20-second limit, a 100 KB request limit and a non-root user. Read `pages` with `pdfinfo` and `text` with `pdftotext`.
- [ ] **Step 6: Write the Docker tests**, calling the service with `docker compose exec`.
  - John's CV: `fits === true`, `pages === 1`. *(C42)*
  - `text` contains his name, both employers and every kept bullet (spaces normalised), and none of `ﬀ ﬁ ﬂ ﬃ ﬄ`. *(C38, C45)*
  - Section names appear in `text` in the Part 1 order. *(C40)*
  - Works with the container's internet access off.
- [ ] **Step 7:** Run `docker compose up -d --build cv-renderer && node --test tests/cv_renderer.test.js`. Expected: PASS. Open the PDF and look at it at levels 1 and 4.
- [ ] **Step 8: Commit** `feat: render a CV as a one-page PDF`

### Task 2: Read the CV into structured data

**Files:** Create `workflows/40_cv_reader.json` (ID `apCvReader000000`), `sql/migrations/001_tailored_cv.sql`, `tests/fixtures/cv/john.tex`. Modify `sql/init.sql`, `workflows/00_ingest_profile.json`. Test: `tests/cv_reader.test.js`.

**Interfaces:**
- Consumes: `{ cv_text, projects_text }`
- Produces: `{ ok, cv: MasterCv, problems: string[] }`, and row 1 of `cv_master (id int PRIMARY KEY, content jsonb NOT NULL, updated_at timestamptz)`

- [ ] **Step 1: Write the migration.** All statements use `IF NOT EXISTS`: `cv_master`; column `app_sessions.cv jsonb`; and `cv_files (id uuid PRIMARY KEY, session_id text, pdf bytea, tex text, created_at timestamptz DEFAULT now())`. Put the same tables in `sql/init.sql`.
- [ ] **Step 2: Write the failing tests**
  - John's `cv.md`: two jobs, with 4 and 3 bullets; employers `Cargoline B.V. (fictional)` and `Shopwise (fictional)`; dates `March 2023`, `present`, `September 2021`, `February 2023`.
  - Every value appears word for word in the source text, after normalising spaces and Markdown or LaTeX marks.
  - `john.tex` with the same content gives the same employers, dates and bullet texts.
  - A CV with no jobs gives `ok: false` and a problem that names the missing part.
- [ ] **Step 3:** Run `node --test tests/cv_reader.test.js`. Expected: FAIL, workflow not found.
- [ ] **Step 4: Build workflow 40.** The strong model copies into the schema. A Code node assigns IDs and removes any value not found word for word, listing it in `problems`. Then store the row.
- [ ] **Step 5: Call it from 00 Ingest Profile.** Also read `cv.tex`. If both files exist, use `cv.tex` and say so in the result. If `ok` is false, keep the previous row.
- [ ] **Step 6:** Import, run the ingest, run Step 3 again. Expected: PASS.
- [ ] **Step 7: Commit** `feat: read the CV into checked, structured data`

### Task 3: Coverage and questions

**Files:** Create `workflows/41_cv_questions.json` (ID `apCvQuestions000`), `tests/fixtures/cv/full_match.json` (a `posting` and `match` where John's CV covers every requirement and keyword). Test: `tests/cv_questions.test.js`.

**Interfaces:**
- Consumes: `{ posting, match, cv: MasterCv, session_id }`. `posting` and `match` are the existing shapes from workers 10 and 12.
- Produces: `{ covered: [{ requirement, priority, evidence }], questions: Question[], missing: string[], not_askable: string[], next: 'ask' | 'tailor', coverage_before: number, reply: string, result? }`
- `missing` holds every requirement or keyword that isn't in the CV, except those in `not_askable`. `next` is `'tailor'` if and only if `missing` is empty.
- When `next` is `'tailor'`, workflow 41 calls workflow 42 with `questions: []` and `message: ''`, puts its output in `result`, and uses its `reply`. That call is added in Task 4, because workflow 42 doesn't exist yet.

- [ ] **Step 1: Write the failing tests** with `en_engineer.txt`
  - Questions include Kubernetes (required), Kafka and Terraform, with Kubernetes first, and `next === 'ask'`. No question is about Python or PostgreSQL. *(C1)*
  - A requirement "Kafka or RabbitMQ" with only RabbitMQ in the CV counts as covered, and Kafka is still asked about. *(C1)*
  - "8+ years of experience" and "Master's degree" are in `not_askable`. *(C1)*
  - Two gaps naming the same skill give one question.
  - At most 10 questions, required first. Anything beyond 10 is named in `reply` as not asked. *(C1)*
  - `full_match.json`: `missing` and `questions` are empty, and `next === 'tailor'`. *(C2)*
  - `full_match.json` with the one keyword `Kafka` added: exactly one question, about Kafka, and `next === 'ask'`. *(C2)*
  - `full_match.json` with one preferred requirement the CV lacks: one question, and `next === 'ask'`. *(C2)*
  - `full_match.json` with "Master's degree" added as a gap: `next === 'tailor'`, and the degree is in `not_askable`. *(C2)*
  - A gap whose only skill word is already in the CV, such as "PostgreSQL administration": still one question, because the matcher found no proof. *(C2)*
- [ ] **Step 2:** Run `node --test tests/cv_questions.test.js`. Expected: FAIL.
- [ ] **Step 3: Build workflow 41.** The cheap model splits gaps and `posting.keywords` into single skills, each with a kind: `skill`, `language`, `certification`, `years`, `degree` or `other`. The first three are asked. `other` is only for things no answer could settle, such as a work permit, location, job title or company name. If in doubt, the kind is `skill`, so the app asks. Code then removes any keyword already in the CV (whole-word match, ignoring case), and builds `missing` from what is left. Every askable gap keeps at least one question, even when its skill word is in the CV. Code sets `next`, numbers the questions and writes `reply` in the Part 2 format. `coverage_before` uses the existing fit score formula: required counts 2, preferred counts 1.
- [ ] **Step 4:** Run Step 2 again. Expected: PASS.
- [ ] **Step 5: Commit** `feat: find missing CV keywords and ask about them`

### Task 4: Write and check the tailored CV

**Files:** Create `workflows/42_cv_tailor.json` (ID `apCvTailor000000`), `tests/fixtures/cv/john_long.json` (a `MasterCv` with 8 bullets in each job and an unrelated project), `tests/fixtures/cv/john_de.json` (John's `MasterCv` in German). Modify `workflows/41_cv_questions.json`, `docker-compose.yml` (`APPLYPILOT_CV_RENDERER_URL`, default `http://cv-renderer:8080`). Test: `tests/cv_tailor.test.js`, `tests/static/workflows.test.js`.

**Rules:** the checklist in Part 1 (C1 to C46). This task doesn't repeat them.

**Interfaces:**
- Consumes: `{ posting, match, cv: MasterCv, questions: Question[], message: string, session_id, test_content? }`; `POST /render` from Task 1. `questions: []` with `message: ''` means nothing was missing.
- `test_content` is for tests only: it replaces the model's content, so a test can feed in a bad line and see the check catch it. No workflow ever passes it.
- Produces: `{ status: 'done' | 'unclear' | 'too_long' | 'failed', answers: Answer[], coverage_before, coverage_after, changes: [{ text, why }], dropped: string[], gaps: string[], file_id, checklist: ChecklistResult[], reply }`

- [ ] **Step 1: Write the failing tests** (questions: 1 Kubernetes, 2 Kafka, 3 Terraform)

  With the real model:
  - `1 no, 2 yes: used it at Cargoline to send tracking events, 3 yes`: a Kafka bullet under Cargoline with source `answer:2`; Terraform only in Skills; Kubernetes nowhere in the PDF text and listed in `gaps`. *(C8, C9, C10)*
  - `2 yes: I read about Kafka once`: no Kafka bullet claims work experience. *(C25)*
  - `2 yes: used it for event streaming` (no employer named): Kafka in Skills only, and `reply` says why. *(C11)*
  - `none`: status `done`, no new skills, `coverage_after === coverage_before`. *(C8)*
  - `1 maybe`: status `unclear`, `reply` asks about question 1 again, and no file is stored.
  - Names, titles, employers, dates and education match the `MasterCv` exactly, apart from date format. *(C22)*
  - Every number in every bullet appears in its sources. *(C24)*
  - No bullet is over 200 characters, contains "I", "my" or a banned phrase, or shares 8 words in a row with the posting unless its source does too. *(C16, C17, C18, C21)*
  - `john_de.json` with an English posting: the CV text stays German. *(C12)*
  - `john_long.json`: at most 5 bullets in the most relevant job and 4 in the other, sorted by relevance, and the unrelated project is left out. *(C3, C4, C5)*
  - The reply names Kubernetes as a gap, lists every ID in `dropped` by its text, and doesn't contain "ATS". *(C13, C46)*
  - `cv_master` is identical before and after a run. *(C28)*
  - `questions: []` and `message: ''`: status `done`, a stored file, and no added skills. *(C2)*
  - `checklist` has each item from 1 to 46 exactly once.
  - Renderer stopped: status `failed`, with a plain message.

  With `test_content`, one bad line per test. Each expects the action in the checklist, and the matching `result` in `checklist`:
  - A bullet starting "Responsible for". *(C14)*
  - A bullet that drops the "40 seconds to 2 seconds" result from its source. *(C15)*
  - A bullet of 201 characters, one with "I built", one with "synergy", and one copying 8 words from the posting. A bullet with "I/O" passes. *(C16, C17, C18, C21)*
  - "Operationalised a polyglot persistence paradigm" for the PostgreSQL bullet. *(C19)*
  - A bullet reworded with no gain for any requirement. *(C20)*
  - A changed employer and a changed date. *(C22)*
  - A bullet with no source, and one with a number its source lacks. *(C23, C24)*
  - "Ran services on Kubernetes" with the Docker bullet as its source. *(C25)*
  - "Go" in Skills without a "yes". *(C26)*
  - A description that isn't in the message, and one of 350 characters. *(C27)*
  - A Kafka bullet under Shopwise when the answer named Cargoline, and Kafka in two bullets. *(C6, C7, C10)*
  - Bullets in the wrong order, and a job with none. *(C3, C4)*

  With a fake renderer:
  - `fits: false`: status `too_long`, no stored file, and the reply names what to shorten. *(C44)*
  - `text` missing an employer: one retry, then status `failed`. *(C45)*

  Offline, in `tests/static/workflows.test.js`: the prompt in workflow 42 lists C1 to C46 once each, and no other workflow mentions `test_content`.
- [ ] **Step 2:** Run `node --test tests/cv_tailor.test.js`. Expected: FAIL.
- [ ] **Step 3: Read the answers.** The cheap model returns `Answer[]`. Code keeps a description only if it appears word for word in the message, cuts it at 300 characters, and treats unanswered questions as "no" *(C8, C27)*. With no questions, this step is skipped.
- [ ] **Step 4: Go through the checklist, then write the content.** The strong model gets the whole checklist, the CV, the posting, the requirements and the "yes" answers. It first returns one result for each of C1 to C46, then the corrected content: for each job and project, bullets `{ sources, text, relevance }` in order, plus the summary and Skills groups. The results come first in the output schema, so the model finishes the checks before it writes. If any item is missing from the results, ask once more. If it is still missing, continue, because Step 5 checks the content anyway.
- [ ] **Step 5: Check the content against the checklist.** Code runs every item marked Code in C1 to C28. Then the strong model, in a separate call, judges every item marked Model, for changed lines only. Apply each item's action from the "If it fails" column, and record it in `checklist`. Run the Code items again after any change, because a fallback can break another item, such as the order or the bullet count.
- [ ] **Step 6: Render and store.** Check that the returned `text` has the name, every employer and every kept bullet, and add the C29 to C46 results to `checklist`. Store the files in `cv_files`, deleting rows older than 24 hours. `fits: false` gives `too_long` and names what to shorten in the CV.
- [ ] **Step 7: Connect workflow 41.** When `next` is `'tailor'`, it calls workflow 42 with no answers. Add a test to `tests/cv_questions.test.js`: `full_match.json` returns `result.status === 'done'` with a `file_id`, and `reply` has no questions. *(C2)*
- [ ] **Step 8:** Run Step 2 again, then `node --test tests/cv_questions.test.js tests/static/*.test.js`. Expected: PASS. Run it three times, because the model's wording varies.
- [ ] **Step 9: Commit** `feat: tailor the CV to the posting with checked facts`

### Task 5: Connect it to the chat

**Files:** Create `workflows/43_cv_file.json` (ID `apCvFile00000000`). Modify `workflows/01_main_orchestrator.json`. Test: `tests/cv_chat.test.js`, `tests/static/workflows.test.js`.

**Interfaces:**
- Consumes: workflows 41 and 42; `cv_master`; `app_sessions.cv` holds `{ status: 'asking' | 'done', questions }`
- Produces: message types `tailor_cv` and `cv_answers`; `GET /webhook/applypilot-cv?id=<uuid>&type=pdf|tex`

- [ ] **Step 1: Write the failing tests**
  - `Tailor my CV` before any posting: asks for a posting.
  - Posting, `Tailor my CV`, then answers: the final reply has a PDF link that returns `application/pdf` with one page.
  - `Tailor my CV` with a CV that covers everything: the first reply has the PDF link and no questions, and the link returns a one-page PDF. The test saves a session built from `full_match.json`. *(C2)*
  - The same session with one extra keyword the CV lacks: the first reply has exactly one question and no PDF link. *(C2)*
  - After a CV made without questions, `1 yes` goes to the normal follow-up.
  - An answer over 400 characters that contains `https://` is read as an answer.
  - `1 yes` with no open questions goes to the normal follow-up.
  - `I used Kafka at Cargoline` with open questions: the reply shows the answer format.
  - While questions are open, `Make it shorter` still shortens the letter and the questions stay open.
  - A new posting in the same chat clears the old questions.
  - An unknown or badly formed file ID gives 404.
  - Demo mode: every new message counts towards the daily limit.
- [ ] **Step 2:** Run `node --test tests/cv_chat.test.js`. Expected: FAIL.
- [ ] **Step 3: Route the messages.** In `Classify Input`, test for approval first, then `tailor_cv`, then `cv_answers`, then links and length:
  - `tailor_cv`: `/^(please\s+)?(tailor|adapt|customi[sz]e)\s+(my|the)\s+(cv|resume|résumé)[.!]*$/i`
  - `cv_answers`: `/^\s*(\d+\s*[.):-]?\s*(yes|no|maybe)\b|none[.!]*\s*$)/i`

  `tailor_cv` runs workflow 41. If `next` is `'ask'`, send the questions. If it is `'tailor'`, workflow 42 has already run, so send its reply with the PDF link.

  Both pass the existing `Check Chat Message` guardrail. `cv_answers` without open questions continues as a follow-up. With exactly one open question, a message starting with `yes` or `no` also counts as its answer. Any other follow-up reply sent while questions are open ends with a one-line reminder of the answer format, so "I used Kafka at Cargoline" isn't silently lost. A blocked message leaves the questions open.
- [ ] **Step 4: Keep the state right.** `Save Session` sets `cv = NULL` for a new posting and leaves it alone for a letter revision. `unclear` keeps `status: 'asking'`. When the questions were skipped, store `{ status: 'done', questions: [] }`.
- [ ] **Step 5: Build workflow 43.** Look up the file by UUID. Reply with `Content-Disposition: attachment; filename="John_Doe_CV.pdf"` (name from the CV, letters and underscores only), `Cache-Control: private, no-store` and `X-Robots-Tag: noindex`. Links start with `WEBHOOK_URL`, or `http://localhost:5678/` when it isn't set.
- [ ] **Step 6:** Add the "Tailor my CV" line to `Build Reply` for new postings.
- [ ] **Step 7:** Run Step 2 again, then `node --test tests/static/*.test.js`. Expected: PASS. Click the link in the local website's chat and confirm the conversation stays open.
- [ ] **Step 8: Commit** `feat: tailor the CV from the chat`

### Task 6: Put it online

**Files:** Modify `deploy/cloud/deploy-cloud-run.sh`, `docs/deploy-cloud-run.md`, `.github/workflows/ci.yml`, `site/index.html`, `site/chat.js`, `README.md`, `docs/architecture.md`.

**Before starting:** finish the serverless plan's Task 6 (retire EC2). Its deploy script can't build the new service, and that server would need it too.

- [ ] **Step 1: 👤 Create the image store** in Artifact Registry, `europe-west1`, with a rule that keeps only the newest image. Storage is free up to 0.5 GB per billing account.
- [ ] **Step 2: Check the image size** with `docker image inspect`. If the compressed image is over 400 MB, make it smaller before pushing.
- [ ] **Step 3: Update the deploy script.** Run the migration on Neon, build for `linux/amd64`, push, then deploy two containers with `--container`. n8n keeps `--port=5678` and gets `--depends-on=cv-renderer`. The renderer gets 1 CPU, 512 MB and a startup probe on `/health`. Set `APPLYPILOT_CV_RENDERER_URL=http://localhost:8080`.
- [ ] **Step 4: Update CI** to build and start `cv-renderer` before the full suite.
- [ ] **Step 5: 👤 Run the ingest** in the admin n8n so Neon has the structured CV.
- [ ] **Step 6: Deploy and check the live chat.** Measure the first message after 20 quiet minutes. It was 83 seconds before this feature. Check that the renderer can't be reached from outside, and look at the billing page after a day, because the second container adds CPU and memory use.
- [ ] **Step 7: Update the website and docs.** Tell visitors they answer as John, that files are deleted after 24 hours, and not to enter personal data. In the README, replace "facts only come from the CV" with "from the CV or your own answers".
- [ ] **Step 8: Commit** `feat: tailored CV in the public demo`

---

## Done when

- A posting, `Tailor my CV` and one answer message give a one-page PDF. When nothing is missing, `Tailor my CV` alone does.
- All 46 checklist items have a passing test.
- Every line in it traces to the CV or an answer, and a "no" never appears as a skill.
- The five Review Focus cases pass.
- You have read three tailored CVs from three different postings and would send them.

## Your notes, and where they are covered

| Your note | Covered in |
|---|---|
| Gemini reads the CV, then matches all requirements, including preferred ones, and keywords | Tasks 2 and 3 |
| Ask about missing skills, with an optional description | Task 3, Part 2 |
| Skip the questions only when everything matches | Part 2 step 2, C2, Tasks 3 to 5 |
| Every rule as a checklist | Part 1, C1 to C46 |
| Find the best place for each skill | C6 and C9 to C11, Part 2 answer table |
| Tailor, then compile to PDF until it is one page | Tasks 1 and 4 |
| CV in LaTeX or Docs format | Part 2: LaTeX now, Docs upload later |
| Easy for HR to read, with researched spacing | Part 1, C29 to C41 |
| No jargon, matched keywords, say how a skill was gained | C6, C14, C15, C18, C19 and C25 |
| No description means no invented story | C9, Part 2 answer table |

[hrdive]: https://www.hrdive.com/news/eye-tracking-study-shows-recruiters-look-at-resumes-for-7-seconds/541582/
[wef]: https://weforum.org/stories/2014/11/what-recruiters-look-your-cv-resume
[huntr]: https://huntr.co/blog/what-recruiters-actually-do-with-your-resume
[zety]: https://zety.com/blog/ats-myths-debunked
[builtin]: https://builtin.com/articles/ai-resume-screening-writing-advice
[cpa]: https://www.cpapracticeadvisor.com/2026/08/13/ai-written-applications-are-now-the-2-red-flag-in-hiring/188492/
[greenhouse]: https://fastcompany.com/91651591/w_32
[cbs]: https://www.cbsnews.com/news/job-applicants-leave-the-jargon-at-home
[simplify]: https://simplify.jobs/blog/how-many-bullet-points-per-job-resume
[cornell]: https://hecec.human.cornell.edu/2019/10/22/how-do-i-format-my-resume
[northwestern]: https://www.northwestern.edu/careers/job-intern-prep/resume-building/resume-samples/
[pitzer]: https://www.pitzer.edu/offices/career-services/resumecv-writing-guide/resume-introduction-and-format
[bu]: https://careers.bu.edu/resources/resumes/
[atsv]: https://atsverification.com/blog/latex-resume-ats-friendly/
[workable]: https://resources.workable.com/stories-and-insights/how-ATS-reads-resumes
[cnbc]: https://www.cnbc.com/2018/12/19/resumego-hiring-managers-prefer-candidates-with-two-page-resumes.html
