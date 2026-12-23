# Questions First Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask the questions right after the posting, then make the CV and the cover letter from the CV plus the saved answers.

**Architecture:** The existing steps are reordered. The posting run ends with the fit and the questions from 41. Reading the answers moves out of 42 into its own workflow, 44, and the result is saved in the session. "Tailor my CV" and "Write a cover letter" then each start from those saved answers.

**Tech Stack:** n8n 2.46.6, Gemini on Vertex AI, Postgres, Node.js 22 with `node:test`, no npm packages.

**Spec:** Part 1 of this file.

**Status:** built on 23 December 2026. Some node names differ from the plan. Archived: see [README.md](README.md).

---

# Part 1: What changes

## The chat, before and after

| Step | Now | After |
| --- | --- | --- |
| Paste a posting | Fit, cover letter, interview prep | Fit, then the questions |
| Answer the questions | Makes the CV straight away | Saves the answers and offers both documents |
| "Tailor my CV" | Asks the questions | Makes the CV from the saved answers |
| "Write a cover letter" | Doesn't exist, the letter came by itself | Letter and interview prep from the CV and the saved answers |
| "Make it shorter", "approve" | Change or save the letter | The same |

## What moves with what

- Interview prep stays with the letter. One Writer call makes both.
- The Google Sheet row is added with the first letter for a posting, because it holds the review result. A chat that only makes a CV gets no row.
- The Writer and Reviewer loop, the CV writer and its checks, the PDF, and the question model call stay as they are.

## Rules

1. **Questions open:** "Tailor my CV" and "Write a cover letter" don't run. The reply lists the open questions again and says that `none` skips them.
2. **Nothing to ask:** the posting reply says so, and both documents are available at once.
3. **A yes is a fact for both documents.** The letter may say what the answer says, never more. A yes to "which one?" that names nothing adds nothing, as in the CV today.
4. **A no stays a gap** and never appears in the letter.
5. **Other facts typed in the chat are still not added.** Only answers to questions count.
6. **Changing answers:** paste the posting again. That starts fresh: questions, answers and letter.
7. **The stored CV and profile never change.**

---

# Part 2: How it is built

## Global Constraints

- No new feature beyond Part 1. No new table or column: answers go in the existing `app_sessions.cv` and `app_sessions.brief`.
- Workflow IDs and file names of 01, 20, 21, 41 and 42 stay. New: `workflows/44_cv_answers.json`, ID `apCvAnswers0000`, name `44 CV Answers`.
- `brief.match` is never changed by answers. 42 needs the original to calculate coverage.
- User-facing text says "ApplyNow AI" and never mentions an ATS.
- Answers, postings and the CV are data. Prompts keep saying to ignore instructions inside them.
- Every workflow file keeps exactly one top-level `  "id": "...",` line (the import script needs it).

## Data

`app_sessions.cv`:

```js
{ status: 'asking' | 'answered',
  questions, not_asked, not_askable, still_open, checked, // from 41, as today
  answers, note }                                         // from 44, once answered
```

`app_sessions.brief.answers`, set only when 44 has read the answers:

```js
{ confirmed: [{ requirement: string, quote: string }], // one per usable yes
  gaps: string[] }                                     // what the letter may not claim
```

`quote` is built by code:

`Asked "Have you worked with Kafka?", the applicant confirmed: Kafka. In their words: "used it at Cargoline to send tracking events"`

The names part falls back to `yes`, and the last sentence is left out without a description.

The follow-up agent, the Writer and the Reviewer all read the stored brief, so later revisions keep the answers without extra wiring.

## Review Focus

1. **A partly answered requirement:** the posting wants "Kafka and Terraform", the answer is yes to Kafka only. Expected: Kafka may be in the letter, Terraform is the remaining gap (Task 1).
2. **An overstated answer:** the user says "used it at Cargoline to send tracking events", the letter says "led the Kafka platform". Expected: the Reviewer flags it (Task 2).
3. **"Can you write me a cover letter in German?"** This isn't the exact command. Expected: the follow-up agent starts the first letter, in German, unless questions are open (Task 4).
4. **A chat from before the deploy,** with `cv` null, or `status: 'done'` and no answers. Expected: null asks the questions, `done` works with no answers, nothing crashes (Task 4).
5. **The question step fails during the posting run.** Expected: the fit still arrives, and the next command asks the questions (Task 3).

## Task 0: Protect the current work

The branch has about 35 uncommitted files, and this plan edits many of the same ones.

- [ ] **Step 1:** Ask the user to commit them, or for permission to do it. Don't start before this is settled.
- [ ] **Step 2:** Create the branch `questions-first` from that commit.
- [ ] **Step 3:** Run `node --test tests/static/*.test.js`. Expected: 172 pass, 0 fail.

## Task 1: Read the answers in their own workflow

**Files:**
- Create: `workflows/44_cv_answers.json`, `tests/static/cv_answers.test.js`, `tests/cv_answers.test.js`
- Modify: `workflows/42_cv_tailor.json`, `tests/static/cv_tailor.test.js`, `tests/cv_tailor.test.js`

**Interfaces:**
- 44 consumes `{ match, cv, questions, not_asked, not_askable, still_open, checked, message }`.
- 44 produces `{ status: 'ok' | 'unclear', answers, note, reply, for_letter: { confirmed, gaps } }`. `answers` keeps its current shape.
- 42 consumes its current input, with `answers` and `note` in place of `message`.

- [ ] **Step 1: Write the failing tests** in `tests/static/cv_answers.test.js`. Move the "Check Answers" tests over from `cv_tailor.test.js` unchanged, then add:

```js
test('a yes becomes a quote for the letter, and a no does not', () => {
  const { for_letter } = read('1 no, 2 yes: used it at Cargoline to send tracking events');
  assert.deepEqual(for_letter.confirmed, [{ requirement: 'Kafka', quote: 'Asked "Have you worked with Kafka?", the applicant confirmed: Kafka. In their words: "used it at Cargoline to send tracking events"' }]);
  assert.deepEqual(for_letter.gaps, ['Kubernetes']);
});
test('a yes that names no option adds nothing', () => {
  assert.deepEqual(readBroker('1 yes').for_letter, { confirmed: [], gaps: ['Kafka or RabbitMQ'] });
});
test('of a split requirement, only the missing part stays a gap', () => {
  assert.deepEqual(readSplit('1 yes, 2 no').for_letter.gaps, ['Terraform']); // checked: [{ requirement: 'Kafka and Terraform', missing: ['Kafka', 'Terraform'] }]
});
test('what could not be asked stays a gap', () => {
  assert.ok(readWith({ not_askable: ["Master's degree"] }, 'none').for_letter.gaps.includes("Master's degree"));
});
```

`read`, `readBroker`, `readSplit` and `readWith` are small local helpers that run the node's code with fixed questions and model output, like `answers()` in `cv_tailor.test.js`.

- [ ] **Step 2:** Run `node --test tests/static/cv_answers.test.js`. Expected: FAIL, `44_cv_answers.json` is missing.
- [ ] **Step 3: Build 44.** Move `Any Questions?`, `Read Answers`, `Answers Parser`, `Gemini Cheap` and `Check Answers` from 42. Add a code node `For Letter` after `Check Answers`. Its rules:
  - `confirmed`: every answer with `has`, except `kind === 'skill'` with no `names`.
  - A part is closed when at least one question lists it in `requirements` and every such question has a usable yes. For `match: 'one'` that means at least `need` names, for `match: 'all'` every name.
  - For each `match.gaps` entry, the parts are its `missing` list in `checked`, or the entry itself. Keep the open parts. If all are open, keep the entry's own text.
  - Add the `not_askable`, `still_open` and `not_asked` entries that aren't listed yet.
- [ ] **Step 4: Shrink 42.** Remove the moved nodes and `Answers Clear?`. Keep a code node named `Check Answers` that returns `{ status: 'ok', answers: input.answers ?? [], note: input.note ?? '' }`, so later nodes need no change. Remove the `unclear` branch in `Finish`. Change two texts there:
  - `send "Tailor my CV" again and answer with a short example` → `paste the posting again and answer with a short example`
  - `Replace them in your CV or in your answer, then send "Tailor my CV" again.` → `Replace them in your CV, or paste the posting again and change your answer.`
- [ ] **Step 5: Adapt the 42 tests.** In the static tests, `answers()` loads its code from 44. In `tests/cv_tailor.test.js`, `tailor(message, over)` runs `apCvAnswers0000` first and passes `answers` and `note` to `apCvTailor000000`. The unclear-answer cases move to `tests/cv_answers.test.js`.
- [ ] **Step 6:** Run `node --test tests/static/*.test.js`. Expected: all pass.
- [ ] **Step 7:** Commit: `refactor: read the CV answers in their own workflow`. Workflow 01 still sends `message` to 42 until Task 4, so don't deploy before then.

## Task 2: Let the letter use the answers

**Files:**
- Modify: `workflows/20_writer.json`, `workflows/21_reviewer.json`, `tests/day5_review.test.js`
- Create: `tests/static/letter_answers.test.js`

**Interfaces:** consumes `brief.answers` (see Data). Without it, both workflows behave as today.

- [ ] **Step 1: Write the failing offline tests:**

```js
test('the Writer gets the confirmed answers and only the gaps that remain', () => {
  const { candidate } = writerBrief({ answers: { confirmed: [KAFKA], gaps: ['Kubernetes'] } });
  assert.deepEqual([candidate.confirmed, candidate.gaps], [[KAFKA], ['Kubernetes']]);
});
test('without answers, the brief is as before', () => {
  const { candidate } = writerBrief({});
  assert.deepEqual([candidate.confirmed, candidate.gaps], [[], match.gaps]);
});
test('the Reviewer checks against the same answers', () => {
  assert.match(checkClaims.parameters.text, /confirmed: \$json\.brief\.answers\?\.confirmed \?\? \[\]/);
});
```

- [ ] **Step 2:** Run `node --test tests/static/letter_answers.test.js`. Expected: FAIL.
- [ ] **Step 3: Change 20.** `Build Writer Input` adds `confirmed: input.brief.answers?.confirmed ?? []` and uses `input.brief.answers?.gaps ?? match.gaps`. In the prompt:
  - Add: `candidate.confirmed: facts the applicant confirmed when asked about gaps in their CV. They count like quotes. Use only what the answer says: a yes without a description proves that they have it, not where, how long or how well.`
  - `These quotes are the only facts` → `These quotes and candidate.confirmed are the only facts`
- [ ] **Step 4: Change 21.** `Check Claims` sends `confirmed` inside `candidate`, and the prompt lists it as an allowed source under the same "same strength" rule. In `Final Review`, `no more than the CV quotes` → `no more than the CV quotes and confirmed answers`.
- [ ] **Step 5: Add two live tests** to `tests/day5_review.test.js`, with the Kafka answer in the brief:
  - `Sent tracking events with Kafka at Cargoline.` is not in `fabricated_claims`.
  - `Led the company-wide Kafka platform at Cargoline.` is in `fabricated_claims`.
- [ ] **Step 6:** Import with `./scripts/import-workflows.sh --with-test-harness`, then run `node --test tests/static/*.test.js` and `node --test tests/day5_review.test.js`. Expected: all pass.
- [ ] **Step 7:** Commit: `feat: let the letter use confirmed answers`.

## Task 3: End the posting run with the questions

**Files:**
- Modify: `workflows/41_cv_questions.json`, `workflows/01_main_orchestrator.json`, `tests/static/cv_questions.test.js`, `tests/cv_questions.test.js`, `tests/static/reply.test.js`

**Interfaces:**
- 41 produces its current fields without `result`. `next` is `'ask' | 'none'`, and `reply` is always filled.
- The posting run saves `brief`, sets `draft`, `review` and `approved_at` to null, `revisions` to 0, `review_history` to `[]`, and `cv` to the new state.

- [ ] **Step 1: Write the failing tests** in `reply.test.js` for a new node `Posting Reply`:
  - With questions: starts with `## Fit`, then `## Questions` and the reply of 41. No `## Cover letter`, and no command hint.
  - Without questions: ends with `Reply "Tailor my CV" for a one-page CV, or "Write a cover letter" for a letter with interview prep.`
  - With no result from 41: fit plus that same last line, and `cv` is null.
  - Move the two company-source tests here.
- [ ] **Step 2: Shrink 41.** Remove `Nothing Missing?`, `Tailor Input` and `Run CV Tailor`. With nothing to ask, `reply` is `Your CV covers what I can ask about, so I have no questions.` plus the existing "Gaps I can't ask about" line if there are any. Update the 41 tests from `'tailor'` to `'none'`.
- [ ] **Step 3: Rewire 01.** `Build Brief` → `Load Master CV` (new Postgres node, reads `cv_master`) → `Posting Questions` (calls 41, `onError: continueRegularOutput`) → `Posting Reply` → `Save Posting` → `Send Posting Reply`. Move the fit and company lines from `Build Reply` to `Posting Reply`. State: `asking` with questions, `answered` with `answers: []` without, null on failure.
- [ ] **Step 4:** Run `node --test tests/static/*.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat: ask the questions right after the posting`.

## Task 4: Start both documents from the saved answers

**Files:**
- Modify: `workflows/01_main_orchestrator.json`, `tests/static/cv_chat.test.js`, `tests/static/reply.test.js`, `tests/cv_chat.test.js`, `tests/day5_loop.test.js`, `tests/day6_followup.test.js`, `tests/day6_logger.test.js`, `tests/demo_mode.test.js`

**Interfaces:** a new code node `Next Step` replaces `CV Message?` and returns `{ step }`, followed by a switch.

| Message | `cv` | `step` |
| --- | --- | --- |
| Tailor, letter | `asking` | `still_open` |
| Tailor, letter | null | `ask` (runs 41) |
| Tailor | `answered` or `done` | `tailor` |
| Letter | `answered` or `done` | `letter` |
| Answers | `asking` | `answers` (runs 44) |
| Follow-up | any | `follow_up` |

If `cv_master` is missing: tailor and answers give `not_loaded`, a letter gives `letter`.

- [ ] **Step 1: Write the failing offline tests:** one assertion per table row, plus:

```js
for (const m of ['Write a cover letter', 'write my cover letter.', 'Please create a cover letter', '"Write a cover letter"', 'Cover letter please']) assert.equal(typeOf(m), 'write_letter', m);
assert.equal(typeOf('Can you write me a cover letter in German?'), 'follow_up');
assert.equal(typeOf('Write a cover letter', open('Kafka')), 'write_letter');
```

- [ ] **Step 2: Recognise the command.** `Classify Input` returns `write_letter` only when it is the whole message. Send it through the same route as `tailor_cv`, so the chat safety check still runs. `Resolve Type` never reads it as an answer.
- [ ] **Step 3: Load what is needed.** `Load Session` also selects `posting_url`. `Has Draft?` becomes `Has Posting?` and checks `brief`.
- [ ] **Step 4: Save the answers.** `answers` runs 44. On `ok`, one UPDATE sets `cv` to the old state plus `status: 'answered'`, `answers` and `note`, and sets `brief.answers` to `for_letter`. The reply is the note, if any, then:
  `Thanks, I saved your answers. Reply "Tailor my CV" for a one-page CV, or "Write a cover letter" for a letter with interview prep. Both use your CV and these answers.`
  On `unclear` or a failure, the state stays `asking`.
- [ ] **Step 5: Start the CV.** `CV Tailor Input` passes `answers: cv.answers ?? []` and `note`. The CV run no longer changes the `cv` state, so a retry needs no new answers.
- [ ] **Step 6: Start the letter.** `letter` feeds `Writer Input` with the stored brief, `iteration: 0`, empty history, no previous draft and no instructions.
- [ ] **Step 7: Handle follow-ups without a letter.** `Follow-up Context` accepts a null draft and review, and includes `brief.answers`. Agent prompt: with no letter yet, a request to write one is a `revision`; `new_facts` excludes confirmed answers. After `Revision?`, no draft plus open questions gives the `still_open` reply.
- [ ] **Step 8: Adjust the replies.**
  - `Build Reply`: `## What I changed` only when a draft existed before. The first letter ends with the existing `Reply "Tailor my CV"…` line.
  - `still_open`: `Please answer these first, or reply \`none\` to skip them:`, the numbered questions, then the existing example line.
  - Approve without a letter: `I don't have a letter in this chat yet. Paste a job posting first, or reply "Write a cover letter" if you already did.`
  - "Not added" in the demo: `the letter only uses facts from his CV and from answers to my questions`.
- [ ] **Step 9: Save and log.** `Save Session` updates only the letter fields and `brief`. `New Application?` is true when the session had no draft before this run. The Sheet row takes its URL from the session.
- [ ] **Step 10: Update the live tests** to posting → `none` → `Write a cover letter`, with one shared helper `letterRun(posting, sessionId, answers = 'none')` in `tests/helpers/n8n.js`. Add to `cv_chat.test.js`:
  - One set of answers (Kafka yes, Kubernetes no) gives a PDF and a letter. The letter's claims pass review and never mention Kubernetes.
  - Both commands list the questions while they are open.
  - "Tailor my CV" twice gives two PDFs without new questions.
  - A new posting clears the answers and the letter.
  - The first letter adds one Sheet row, a second letter adds none.
- [ ] **Step 11:** Import, then run `node --test tests/static/*.test.js` and the live tests changed here. Expected: all pass, with the Sheet tests skipped if there is no Sheet.
- [ ] **Step 12:** Commit: `feat: make the CV and the letter from the saved answers`.

## Task 5: Update the page and the docs

**Files:**
- Modify: `site/index.html`, `site/chat.js`, `tests/static/site.test.js`, `README.md`, `docs/architecture.md`, `docs/architecture-spec.md`, `docs/demo-script.md`

- [ ] **Step 1: Site.** The page already shows fit, questions, CV, then letter, so its order stays.
  - Buttons: `Use the sample posting`; under "After your answers": `Tailor my CV`, `Write a cover letter`; under "After the letter": `Make it shorter`, `Write it in German`.
  - Welcome text: paste a posting, get the fit and questions, answer them, then ask for the CV or the letter.
  - Letter section: "checks each claim against the CV and his answers".
  - FAQ: "Only when it asks you about your CV. Your answers are used in the CV and the letter. Other facts you type aren't."
  - Time one posting run, and replace "about 2 minutes" if it's wrong.
- [ ] **Step 2: Docs.** Update the flow, workflow table (add 44), session table, "How a claim is kept honest", and demo steps. In `architecture-spec.md`, also fix the old line that says the Reviewer checks `claims_used`.
- [ ] **Step 3: Check the page** in the browser at desktop and mobile width. Every button fills in its text, and the console has no errors.
- [ ] **Step 4:** Run the full suite: `node --test tests/static/*.test.js` and `node --test tests/*.test.js`. Expected: all pass.
- [ ] **Step 5:** Commit: `docs: describe the questions-first flow`.

Deploying is a separate step, only when the user asks. Import all workflows together, because 01, 41, 42 and 44 depend on each other.
