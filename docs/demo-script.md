# Demo script (3 minutes)

**Before recording:**

- Set `APPLYPILOT_WRITER_TEST_INSTRUCTION` (the Kubernetes sentence from the README), run `docker compose up -d`, and do one warm-up run.
- Pre-run the main posting in a chat session, because a live run takes about 2 to 8 minutes. On camera, scroll through the finished reply instead of waiting.
- Open three tabs: the n8n chat page, the `01 Main Orchestrator` canvas, and the Google Sheet.
- Use `tests/fixtures/postings/en_engineer.txt` as the posting.

Kubernetes isn't anywhere in John Doe's profile. That's why the forced sentence is a lie the Reviewer has to catch.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00–0:15 | Chat page, posting pasted | "This is ApplyNow AI, a job-application agent I built in n8n. I paste a job posting, and it gives back a fit analysis, a cover letter and interview prep. The candidate, John Doe, is fictional." |
| 0:15–0:40 | `01` canvas, zone by zone | "One orchestrator workflow runs everything. First, safety checks: hidden instructions in a posting are blocked. Then a planner writes a to-do list, and a loop hands each step to a specialist worker: posting analyzer, company researcher, CV matcher. That's **Plan and Execute** and **Orchestrator-Worker**." |
| 0:40–1:00 | n8n execution view: the planner's output | "Here's the plan it made, with its reasons. The company researcher is an agent with web search and a page fetcher, and it decides what to look up. That's **Tool Use**." |
| 1:00–1:25 | **Fit** section | "Fit score: every matched requirement is backed by an exact quote from the CV, and code checks each quote word for word. Gaps are listed honestly, and preferred skills count less than required ones." |
| 1:25–2:05 | **Forced test** section with the **Caught and removed** line, then the letter. Caption: **FORCED TEST** | "This is a forced test. I made the system add a false sentence to the first draft: five years of Kubernetes. John has never used Kubernetes. A separate Reviewer checks every claim against the CV quotes, caught it, and sent the letter back, and the second draft is clean. That's **Reflection**. It's capped at two revisions, and anything still unproven shows up as a warning." |
| 2:05–2:35 | Type `Make it shorter`, then show the pre-run result | "Follow-ups use the saved session and chat memory, so it revises without redoing the research. The Reviewer checks the new version too. If I claim a new skill in chat, it refuses: only the CV counts as evidence." |
| 2:35–2:50 | Type `approve`, then switch to the Sheet tab | "Approve saves the letter to long-term memory as a style example for next time. That's **Memory**. And every application is logged to a Google Sheet." |
| 2:50–3:00 | README on GitHub | "Everything runs locally in Docker. The setup and the five patterns are explained in the README. Link below." |

**Checklist:** all five patterns named, the forced test captioned on screen, the persona called fictional, and no API keys or credential screens shown.
