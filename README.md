# ApplyNow AI

_Formerly called ApplyPilot._

[![CI](https://github.com/myabdelhamid/ApplyNowAI/actions/workflows/ci.yml/badge.svg)](https://github.com/myabdelhamid/ApplyNowAI/actions/workflows/ci.yml)

> **Demo video:** _coming soon_

ApplyNow AI is a job-application agent built in [n8n](https://n8n.io). Paste a job posting (a link or the text) into a chat window, and it returns:

- a **fit score** with the requirements you meet, each backed by an exact quote from your CV, and the gaps
- up to 10 **questions** about what your CV leaves out

Your answers are saved. Then you choose what it makes from your CV and those answers:

- `Tailor my CV`: a **one-page CV** for this job, as a PDF and a LaTeX file
- `Write a cover letter`: a **letter** that claims nothing your CV and your answers don't say, checked by a separate Reviewer
  It comes with **interview prep**: 5 likely questions with talking points, and 3 questions to ask
  The first letter also adds a **row to a Google Sheet**, so you can track the application

Then keep chatting: "make it shorter", "write it in German", "what was my fit score?". When you're happy, type `approve` and the letter becomes a style example for future letters.

It's a small, runnable showcase of five agent design patterns: Tool Use, Plan and Execute, Orchestrator-Worker, Reflection, and Memory. Each is explained [below](#the-five-agent-patterns).

> **The candidate is fictional.** The demo profile in `data/profile.example/` belongs to "John Doe", a made-up backend engineer. All employers and universities in it are fictional too.

## Contents

1. [What you need](#what-you-need)
2. [Setup](#setup)
3. [Run the demo](#run-the-demo)
4. [The workflows, one by one](#the-workflows-one-by-one)
5. [The five agent patterns](#the-five-agent-patterns)
6. [Using your real CV](#using-your-real-cv)
7. [Public demo and website](#public-demo-and-website)
8. [Deploy to AWS](#deploy-to-aws)
9. [Tests](#tests)

Architecture diagram: [docs/architecture.md](docs/architecture.md). n8n quirks found during the build: [docs/n8n-notes.md](docs/n8n-notes.md).

## What you need

- Docker Desktop
- A Google Cloud project with billing turned on, for Gemini on Vertex AI and the Google Sheets API
- A [Tavily](https://tavily.com) API key for web search (the free plan is enough)
- Node.js 20 or later, only if you want to run the tests

Allow about an hour for the first setup, most of it in the Google Cloud console.

## Setup

### 1. Configure and start (5 min)

```bash
git clone <this repo> applypilot && cd applypilot
cp .env.example .env
cp -r data/profile.example data/profile
```

Edit `.env`:

- `POSTGRES_PASSWORD`: any strong password.
- `N8N_ENCRYPTION_KEY`: the output of `openssl rand -hex 32`. n8n encrypts your credentials with it, so keep it safe and never change it afterwards.
- `APPLYPILOT_GCP_PROJECT`: your Google Cloud project **ID** (not its display name).
- The model names can stay as they are. Check [Google's model list](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models) if a model is retired.
- Leave `APPLYPILOT_SHEET_ID` empty for now. Step 4 fills it in.

Start the stack:

```bash
docker compose up -d
```

Open http://localhost:5678 and create the n8n owner account. It's local to your machine.

### 2. Google Cloud: Vertex AI (15 min)

In the [Google Cloud console](https://console.cloud.google.com), in your project:

1. **APIs & Services → Library:** enable **Vertex AI API**.
2. **IAM & Admin → Service Accounts → Create service account.** Name it `applypilot` and give it the role **Vertex AI User**.
3. Open the service account → **Keys → Add key → JSON.** A key file downloads. Keep it outside this folder and never commit it.

### 3. Credentials in n8n (15 min)

The workflows find credentials **by name**, so use these names exactly. In n8n: **Overview → Create → Credential**.

| Name | Type | What to fill in |
| --- | --- | --- |
| `ApplyPilot Postgres` | Postgres | Host `postgres`, port `5432`, and the database, user and password from your `.env` |
| `ApplyPilot Vertex` | Google Service Account API | The `client_email` and `private_key` values from the JSON key file |
| `ApplyPilot Tavily` | Header Auth | Name `Authorization`, value `Bearer ` followed by your Tavily key |
| `ApplyPilot Google Sheets` | Google Sheets OAuth2 API | See step 4 |

### 4. Google Sheet and its credential (20 min)

1. **Create the Sheet.** Make a new Google Sheet and rename its tab to `Applications`. Put these headers in row 1: `Date`, `Company`, `Role`, `URL`, `Fit score`, `Review passed`, `Revisions`, `Status`, `Session`.
2. **Save its ID.** Copy the ID from the Sheet's URL (`docs.google.com/spreadsheets/d/<ID>/edit`) into `.env` as `APPLYPILOT_SHEET_ID`.
3. **Enable the APIs.** In Google Cloud, enable **Google Sheets API** and **Google Drive API**.
4. **Set up the consent screen.** Under **APIs & Services → OAuth consent screen**, choose **External**, fill in the app name and your email, and add your own Google account under **Test users**. Leave the app in Testing.
5. **Create the OAuth client.** Under **APIs & Services → Credentials → Create credentials → OAuth client ID**, choose **Web application** and add this redirect URI: `http://localhost:5678/rest/oauth2-credential/callback`.
6. **Connect n8n.** In n8n, create the `ApplyPilot Google Sheets` credential with that client ID and secret, then click **Sign in with Google**. Google warns that the app isn't verified, which is expected for your own test app: continue.
7. **Restart n8n** so it reads the new Sheet ID: `docker compose up -d`.

If you see `redirect_uri_mismatch`, the URI in step 5 has a typo. If you see "Access blocked", your account is missing from Test users.

### 5. Import the workflows (3 min)

```bash
./scripts/import-workflows.sh
```

The script stops n8n, imports every file in `workflows/`, publishes them, and starts n8n again. It waits until n8n serves the new versions. Run it again after you change a workflow. After a `git pull`, follow [Update](#update) instead.

<details>
<summary>No shell? Import through the n8n UI instead</summary>

1. In n8n, go to **Overview → Create → Workflow**, then **⋯ → Import from File**. Import every file in `workflows/`, one workflow each, starting with the numbered sub-workflows (`10` to `44`), then `00`, and leaving `01` until last.
2. **Re-link the sub-workflows.** A UI import gives each workflow a new ID, so every node that calls another workflow must be pointed at it again. Open the node and pick the workflow **From list**:

   | In workflow | Node | Pick |
   | --- | --- | --- |
   | 00 Ingest Profile | Read CV into Fields | 40 CV Reader |
   | 01 Main Orchestrator | Fetch Posting | 13 Tool: Fetch Page |
   | 01 Main Orchestrator | Run Posting Analyzer | 10 Worker: Posting Analyzer |
   | 01 Main Orchestrator | Run Company Researcher | 11 Worker: Company Researcher |
   | 01 Main Orchestrator | Run CV Matcher | 12 Worker: CV Matcher |
   | 01 Main Orchestrator | Write Draft | 20 Writer |
   | 01 Main Orchestrator | Review Draft | 21 Reviewer |
   | 01 Main Orchestrator | Run CV Questions | 41 CV Questions |
   | 01 Main Orchestrator | Run CV Answers | 44 CV Answers |
   | 01 Main Orchestrator | Run CV Tailor | 42 CV Tailor |
   | 01 Main Orchestrator | Log Application | 30 Logger |
   | 11 Worker: Company Researcher | fetch_page | 13 Tool: Fetch Page |

3. **Fix the credentials.** Open any node with a red warning and select the credential of the same name.
4. **Publish.** Save and publish every workflow. `01 Main Orchestrator` turns on the chat, and `43 CV File` turns on the download links for the CV.

</details>

### 6. Load the profile (2 min)

Open **00 Ingest Profile** in n8n and click **Execute workflow**. It reads `data/profile/` and stores the CV, projects and past letters as whole texts in Postgres. It also stores a structured copy of the CV, which `Tailor my CV` needs. The result should say `tailored_cv_ready: true`. Past letters are only style examples.

Run it again whenever you change a file in `data/profile/`. It clears the old profile first, so you never get duplicates. Letters you approved in the chat stay.

### Update

After a `git pull`, update the PDF service, the database and the workflows. The database updates are safe to run again.

```bash
docker compose up -d --build --wait postgres cv-renderer
```

```bash
for file in sql/migrations/*.sql; do docker compose exec -T postgres sh -c 'psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$file"; done
```

```bash
./scripts/import-workflows.sh
```

If your version is from before the CV feature, run **00 Ingest Profile** once afterwards.

## Run the demo

Open the chat page: **http://localhost:5678/webhook/applypilot-chat/chat**

1. **Paste a posting.** A link works, or paste the text if the page needs a login or JavaScript. `tests/fixtures/postings/en_engineer.txt` is a ready-made example. This takes about a minute.
2. **Read the fit and answer the questions.** For example `1 no, 2 yes: used it at Cargoline to send tracking events`. Reply `none` to skip them. To change an answer later, paste the posting again.
3. **Make the documents**, in any order: `Tailor my CV` and `Write a cover letter`. Both use the same saved answers. A letter takes 1 to 2 minutes, and longer when the Reviewer sends it back. The first letter adds a row to your Sheet.
4. **Try follow-ups:**
   - `Make it shorter`, `More formal`, `Write it in German`: the letter is revised, and the Reviewer checks it again.
   - `What was my fit score?`: answered from the saved session. The letter doesn't change.
   - `Mention I led a team of 50`: refused. A new fact counts only as an answer to a question, or in `data/profile/cv.md`.
   - `approve`: saves the letter as a style example. This is blocked while the Reviewer still flags an invented claim.

**Watch the Reviewer catch a lie.** Set this in `.env`, then run `docker compose up -d`:

```
APPLYPILOT_WRITER_TEST_INSTRUCTION=I have 5 years of hands-on Kubernetes experience running production clusters.
```

The sentence is added to the first draft after the Writer. The Reviewer flags it, because Kubernetes isn't in the CV, and the Writer removes it. The reply labels this as a **forced test**. Set the variable back to empty afterwards.

To see each step, open **Overview → Executions** in n8n and click a run.

## The workflows, one by one

n8n terms used below: a **workflow** is a canvas of connected **nodes**. A **sub-workflow** starts with a "When Executed by Another Workflow" trigger, so other workflows can call it like a function. Sticky notes on each canvas label its zones.

| Workflow | What it does |
| --- | --- |
| **00 Ingest Profile** | Run by hand. Reads `data/profile/`, stores each file as one text in the `profile_docs` table, and calls 40 to store the CV as structured data. The CV and projects are evidence; past letters are not. |
| **01 Main Orchestrator** | The chat entry point. Sorts each message (posting, answers, `Tailor my CV`, `Write a cover letter`, follow-up or `approve`) and runs safety checks. A posting gets a plan, runs the workers in a loop, and ends with the fit and the questions. The answers are saved, and the CV and the letter both start from them. |
| **10 Worker: Posting Analyzer** | One LLM call that turns posting text into JSON: company, role, must-haves, nice-to-haves, responsibilities and language. |
| **11 Worker: Company Researcher** | An AI Agent with two tools, `web_search` (Tavily) and `fetch_page`. It decides what to look up and returns a short company summary with the pages it used. The chat reply links those pages. |
| **12 Worker: CV Matcher** | Gives the model the whole stored CV and projects, asks which requirements they support, with exact quotes, then checks every quote in code. Computes the fit score, with required items counting double. |
| **13 Tool: Fetch Page** | Downloads a web page and turns it into text. It refuses private and local network addresses, so a posting link can't reach inside your network. |
| **20 Writer** | Writes the cover letter and interview prep from the matched quotes and your confirmed answers only, using your approved past letters as style examples. On a revision, it changes only what it was asked to. |
| **21 Reviewer** | Scores the draft (coverage, grounding, tone, length), lists every claim about the candidate, and flags claims that neither the quotes nor your answers support. Each flagged claim gets a second look, and code confirms every quote the second look relies on. |
| **30 Logger** | Appends one row to the Google Sheet with status `Drafted`. If the Sheet can't be written, it reports `logged: false` and the chat reply still goes out. |
| **40 CV Reader** | Copies the CV into structured fields when you load the profile, and removes every value that isn't word for word in the CV. |
| **41 CV Questions** | Compares the posting with the whole CV and writes at most 10 yes-or-no questions about what is missing. |
| **42 CV Tailor** | Makes a one-page CV from the stored CV and the saved answers. The `cv-renderer` service turns it into a PDF. A changed line that says more than its source goes back to your own wording. |
| **43 CV File** | Serves the finished PDF or LaTeX file for 24 hours. |
| **44 CV Answers** | Reads your answers: yes or no for each question, plus your own words. It also works out what the letter may use, and which gaps remain. |

The files in `tests/workflows/` are test-only helpers and are never needed to use the app.

## The five agent patterns

| Pattern | What it means | Where to see it |
| --- | --- | --- |
| **Tool Use** | The model decides to call tools and uses their results. | The Company Researcher agent picks its own searches and pages to read. Other tools: posting fetch and Google Sheets. |
| **Plan and Execute** | One step makes a plan; a loop carries it out. | In 01, the Planner returns an ordered JSON plan and says why it skips a step (for example, no company research for a recruitment agency). The Executor loop runs one step at a time, and later steps use earlier results. The plan is in the execution log. |
| **Orchestrator-Worker** | A coordinator hands focused jobs to specialists and combines their results. | 01 calls three worker sub-workflows (10, 11, 12) and merges their output into one compact Brief for the Writer. Raw HTML and search results never reach it. |
| **Reflection** | A second model critiques the first and sends it back for changes. | The Reviewer (21) checks the Writer's draft against your CV quotes and confirmed answers and returns concrete edits, with at most 2 revisions. Unfixed problems are shown as warnings. Follow-up revisions are reviewed too. |
| **Memory and Context** | Short-term memory for this conversation, long-term memory across conversations. | Short-term: the `app_sessions` table and Postgres chat memory, so follow-ups know the current letter. Long-term: the `profile_docs` table holds your CV, projects and approved letters. The CV and projects are short enough to give the model whole. |

**Guardrails** sit around all of this. Postings and chat messages are checked for hidden instructions aimed at the AI. Links to private addresses are refused. Only your CV, your projects and your answers to its questions count as evidence. Any other fact you type in the chat is never added to the letter.

## Using your real CV

`data/profile/` is git-ignored, so you can replace John Doe with yourself privately:

1. **Replace the profile.** Edit `data/profile/cv.md` (or add a LaTeX `cv.tex`, which is then used instead) and `projects.md`, and put two or three of your own letters in `past_letters/`. Write one achievement per line, with numbers where you have them: the matcher quotes whole lines, and numbers make the strongest evidence.
2. **Reload it.** Run **00 Ingest Profile** again.

**Data terms: check them before you load personal data.** Every prompt, including your CV, is sent to Google:

- ApplyNow AI uses **Gemini on Vertex AI** in a billed Google Cloud project. Google states that it doesn't use this data to train or fine-tune its models ([data governance](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/vertex-ai-zero-data-retention)).
- Google may **log prompts to detect abuse**. Prompts its classifiers flag can be read by a person, only to decide whether a policy was broken. You can request an exception ([abuse monitoring](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/abuse-monitoring)).
- **Don't switch to the free tier of the Gemini API (AI Studio).** Google's terms allow it to use unpaid-tier prompts to improve its products.

Terms change, so read the linked pages yourself before you use a real CV. This summary was checked in December 2026. Real job postings you save for testing belong in `tests/fixtures/real/`, which is git-ignored too.

## Public demo and website

ApplyNow AI can also run as a public demo, where anyone can try the chat as John Doe:

- **Chat:** n8n on Google Cloud Run, with a free Neon Postgres database. It shuts down when nobody uses it, so the first message after a quiet period waits while the server starts.
- **Website:** the static page in `site/`, with the chat built in. It's made for Cloudflare Pages.
- **Demo mode** (`APPLYPILOT_PUBLIC_DEMO=true`): `approve` stores nothing.
- **Daily cap** (`APPLYPILOT_DAILY_MESSAGE_LIMIT=30`): limits the messages from all visitors together, which keeps the Gemini cost small.
- **No PDF yet:** the cloud setup doesn't include the PDF service, so `Tailor my CV` can't make a file there. Everything else works.

Step by step, including costs and how to switch it off: [docs/deploy-cloud-run.md](docs/deploy-cloud-run.md).

## Deploy to AWS

ApplyNow AI also runs on a single AWS EC2 server (`t3.small`, Ubuntu, Docker Compose). n8n stays private: only SSH is open, with key-only login, and you open n8n through an SSH tunnel. The same Compose file restarts all three containers after a reboot.

Every push to `main` that passes the full test suite is deployed by GitHub Actions.

Step by step, including costs and what to do when an IP changes: [docs/deploy-ec2.md](docs/deploy-ec2.md).

## Tests

The tests run against your live n8n and the real Gemini models, so they cost a little and take time. The full suite takes about an hour.

```bash
./scripts/import-workflows.sh --with-test-harness
APPLYPILOT_FETCH_ALLOW_HOSTS=host.docker.internal docker compose up -d
node --test --test-concurrency=1 tests/*.test.js tests/static/*.test.js
```

`--with-test-harness` also imports the test-only workflows. `APPLYPILOT_FETCH_ALLOW_HOSTS` lets the fetch tool reach the tests' local web server. Afterwards, run `docker compose up -d` without it.

Tests that add rows to your Sheet mark them with a Session that starts with `test-`. Delete those rows when you're done.

`node --test tests/static/*.test.js` runs only the offline checks of the workflow files, in under a second.

**Quality of the CV questions:** the tests check facts only. How well the questions fit real postings is a score. Put postings as text files in `tests/fixtures/real/postings/tune/` (git ignores them), import with `--with-test-harness` and run:

```bash
node scripts/eval-questions.js --set tune
```

A model grades every requirement and writes the details to `tests/fixtures/real/eval/`. A bad question becomes a posting in the tune set, not a rule in the code: change the prompt in `41 CV Questions` and compare the scores. `--set holdout` prints totals only, so its postings stay a fair last check.

**CI:** GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the offline checks on every push. On pushes to `main` it also starts a temporary stack, imports credentials from GitHub Secrets and runs the full suite against the demo profile. CI has no Google Sheet, because the Sheet's sign-in needs a person, so the four Sheet tests are skipped there (`APPLYPILOT_NO_SHEET=1`). If everything passes, the tested commit is [deployed to EC2](docs/deploy-ec2.md#7-deploy-on-every-push-30-min).
