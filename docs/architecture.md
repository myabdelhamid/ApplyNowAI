# ApplyNow AI architecture

ApplyNow AI is fourteen n8n workflows on one Postgres database. `01 Main Orchestrator` receives every chat message and calls most of the others. Two run on their own: `00 Ingest Profile` loads the profile, and `43 CV File` serves the finished CVs. A small separate service, `cv-renderer`, makes the PDF.

## System flow

```mermaid
flowchart TD
    chat([Chat message]) --> classify{Classify input}

    classify -->|link| fetch["13 Fetch Page<br/>public addresses only"]
    classify -->|pasted text| check
    fetch --> check["Check Posting<br/>guardrail: hidden instructions"]
    check -->|blocked| refuse([Refusal])
    check -->|passed| plan["Planner<br/>ordered JSON plan, skips explained"]

    plan --> loop{{"Executor loop<br/>one step at a time"}}
    loop -->|analyze_posting| w10["10 Posting Analyzer"]
    loop -->|research_company| w11["11 Company Researcher<br/>agent + web_search + fetch_page"]
    loop -->|match_cv| w12["12 CV Matcher<br/>whole CV, exact quotes"]
    w10 --> isPosting{Requirements found?}
    isPosting -->|no| notPosting([Ask for a posting])
    isPosting -->|yes| loop
    w11 --> loop
    w12 --> loop
    loop -->|done| brief["Build Brief<br/>compact state, no raw HTML"]

    brief --> savePosting[("Save posting<br/>clears old answers and letter")]
    savePosting --> questions["41 CV Questions<br/>what does the CV leave open?"]
    questions --> asked([Fit and questions])

    classify -->|any other message| guard["Check Chat Message<br/>guardrail"]
    guard --> load[(Load session)]
    load --> next{Next step}
    next -->|answers| answers["44 CV Answers<br/>yes or no, own words"]
    answers --> saved[("Save answers<br/>for the CV and the letter")]
    next -->|CV or letter, questions open| open([Questions again])
    next -->|Tailor my CV| tailor["42 CV Tailor<br/>one page, every line checked"]
    tailor --> render["cv-renderer<br/>LaTeX to a one-page PDF"]
    render --> pdf(["PDF and LaTeX links<br/>served by 43 CV File"])
    next -->|Write a cover letter| writer
    next -->|follow-up| agent["Follow-up Agent<br/>Postgres chat memory"]
    agent -->|question| answer([Answer])
    agent -->|"change, or a first letter"| instr["Revision instructions<br/>no new facts"]
    agent -->|"first letter, questions open"| open
    instr --> writer

    writer["20 Writer<br/>letter + interview prep"] --> reviewer["21 Reviewer<br/>check claims, second look,<br/>verify quotes in code"]
    reviewer --> pass{Passed?}
    pass -->|"no, fewer than 2 revisions"| writer
    pass -->|"yes, or 2 revisions done"| save[("Save letter")]
    save --> first{First letter?}
    first -->|yes| logger["30 Logger<br/>Google Sheet row"]
    first -->|no| reply
    logger --> reply([Chat reply])

    classify -->|approve| approve{Open invented claims?}
    approve -->|yes| blocked([Approval blocked])
    approve -->|no| store[("Store letter<br/>as a style example")]
```

The profile is loaded separately, by hand:

```mermaid
flowchart LR
    files["data/profile/"] --> ingest["00 Ingest Profile"]
    ingest --> docs[("profile_docs<br/>whole texts")]
    ingest --> reader["40 CV Reader<br/>copies the CV into fields"]
    reader --> master[("cv_master<br/>structured CV")]
```

If the questions couldn't be made with the posting, the next `Tailor my CV` or `Write a cover letter` asks them.

Follow-up revisions go through the same Writer and Reviewer loop as the first letter, so every letter is checked against the same rules.

## Where state lives

| Store | What it holds | Lifetime |
| --- | --- | --- |
| `app_sessions` (Postgres) | Brief with the confirmed answers, CV questions and answers, current draft, review, revision count, review history, approval time | Per chat session |
| `app_chat_histories` (Postgres chat memory) | The last 10 follow-up messages | Per chat session |
| `profile_docs` | The CV, projects and past letters, each as one whole text | Until you run `00 Ingest Profile` again. Letters approved in the chat stay |
| `cv_master` | The CV as structured data, for the questions and the tailored CV | Until you run `00 Ingest Profile` again |
| `cv_files` | Finished CVs, as PDF and LaTeX | Links work for 24 hours. Older files are deleted when the next CV is made |
| `demo_messages` | One row per message, for the daily cap. Used only when a cap is set | Permanent |
| Google Sheet `Applications` | One row per posting, added with its first letter | Permanent, you edit the Status column |

Past letters, including approved ones, only teach the Writer your style. The CV Matcher and Reviewer read the CV and projects only, so a letter can never become proof of a skill.

## How a claim is kept honest

1. **CV Matcher:** the model must support every match with exact quotes from the CV or projects. Code checks each quote word for word against the stored text and drops any match whose quotes don't appear there.
2. **Answers:** the applicant's yes to a question about a gap counts as a fact, in the words they used. Code turns it into a quote; a no stays a gap. ApplyNow AI can't check whether an answer is true.
3. **Writer:** gets only the matched quotes and confirmed answers, never the raw CV. Its claims must be no stronger than the quote ("AWS basics" stays basics).
4. **Reviewer:** lists every claim about the candidate and checks it against the quotes and confirmed answers. Unsupported claims get a second look. A claim is cleared only if its supporting quote is found, in code, in the stored CV or projects.
5. **Loop:** a failed review sends concrete edit instructions back to the Writer, at most twice. Anything still unsupported is shown as a warning, and blocks "approve".

## How the tailored CV stays honest

The model chooses, orders and words the lines. Code copies the names, employers and dates from the stored CV, and checks every line. A second model call judges the changed lines. A line that says more than its source goes back to the CV's own wording. The PDF's text is read back before the file is stored.

## Data contracts

Every LLM step that feeds another step returns JSON through a Structured Output Parser. The schemas are in [architecture-spec.md](architecture-spec.md#data-contracts).
