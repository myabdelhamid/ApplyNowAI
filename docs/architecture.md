# ApplyNow AI architecture

ApplyNow AI is nine n8n workflows on one Postgres database. `01 Main Orchestrator` receives every chat message and calls the others.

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
    loop -->|match_cv| w12["12 CV Matcher<br/>pgvector evidence, exact quotes"]
    w10 --> isPosting{Requirements found?}
    isPosting -->|no| notPosting([Ask for a posting])
    isPosting -->|yes| loop
    w11 --> loop
    w12 --> loop
    loop -->|done| brief["Build Brief<br/>compact state, no raw HTML"]

    brief --> writer["20 Writer<br/>letter + interview prep"]
    writer --> reviewer["21 Reviewer<br/>check claims, second look,<br/>verify quotes in code"]
    reviewer --> pass{Passed?}
    pass -->|"no, fewer than 2 revisions"| writer
    pass -->|"yes, or 2 revisions done"| save[("Save session<br/>app_sessions")]
    save --> newApp{New posting?}
    newApp -->|yes| logger["30 Logger<br/>Google Sheet row"]
    newApp -->|no| reply
    logger --> reply([Chat reply])

    classify -->|follow-up| guard["Check Chat Message<br/>guardrail"]
    guard --> load[(Load session)]
    load -->|no draft| askPosting([Ask for a posting])
    load -->|draft| agent["Follow-up Agent<br/>Postgres chat memory"]
    agent -->|question| answer([Answer])
    agent -->|change request| instr["Revision instructions<br/>no new facts"]
    instr --> writer

    classify -->|approve| approve{Open invented claims?}
    approve -->|yes| blocked([Approval blocked])
    approve -->|no| store[("Store letter<br/>as a style example")]
```

Follow-up revisions go through the same Writer and Reviewer loop as a new posting, so every letter is checked against the same rules.

## Where state lives

| Store | What it holds | Lifetime |
| --- | --- | --- |
| `app_sessions` (Postgres) | Brief, current draft, review, revision count, review history, approval time | Per chat session |
| `app_chat_histories` (Postgres chat memory) | The last 10 follow-up messages | Per chat session |
| `applypilot_profile` (pgvector) | CV and project chunks (`evidence = yes`) and whole past letters (`evidence = no`) | Until you run `00 Ingest Profile` again |
| Google Sheet `Applications` | One row per new posting | Permanent, you edit the Status column |

Past letters, including approved ones, only teach the Writer your style. The CV Matcher and Reviewer read evidence chunks only, so a letter can never become proof of a skill.

## How a claim is kept honest

1. **CV Matcher:** the model must support every match with exact quotes from a CV chunk. Code checks each quote word for word against the stored text and drops any match whose quotes don't appear there.
2. **Writer:** gets only the matched quotes, never the raw CV. Its claims must be no stronger than the quote ("AWS basics" stays basics).
3. **Reviewer:** lists every claim about the candidate and checks it against the quotes. Unsupported claims get a second look. A claim is cleared only if its supporting quote is found, in code, in that claim's chunks.
4. **Loop:** a failed review sends concrete edit instructions back to the Writer, at most twice. Anything still unsupported is shown as a warning, and blocks "approve".

## Data contracts

Every LLM step that feeds another step returns JSON through a Structured Output Parser. The schemas are in [architecture-spec.md](architecture-spec.md#data-contracts); the CV Matcher's output changed during the build to `{matched: [{requirement, priority, quotes, evidence}], gaps, fit_score, angle}`.
