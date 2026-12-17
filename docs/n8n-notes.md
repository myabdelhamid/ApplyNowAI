# n8n notes

Things that work differently from what you might expect on n8n 2.46.6.

## Carrying state through the Executor loop

`01 Main Orchestrator` runs the plan with Split Out → Loop Over Items → Switch → one Execute Workflow node per action, and each worker loops back.

The loop doesn't carry an accumulating `state` object. Two Code nodes read earlier results by node name instead:

- **Step Input** (before the Switch) builds each worker's input. For example, the researcher gets `company` from `$('Run Posting Analyzer').last().json`.
- **Build State** (on the loop's done output) collects `$(name).last().json` from each worker, or `null` when `$(name).isExecuted` is false because the step was skipped.

Why: static data doesn't persist in sub-workflow and test runs, and passing a growing object around the loop mixes it with the worker items. Reading by node name needs no extra plumbing and keeps raw posting text and search results out of `state`.

## Other quirks

- **Code nodes:** `URL()` isn't available in the sandbox, so parse hosts with a regex.
- **Code nodes:** `item.pairedItem` is renumbered to the node's own items. Use `$('Node').itemMatching(i)` to trace an item back to its source.
- **Guardrails node v2:** passes the checked text on as `guardrailsInput`.
- **After import:** n8n serves the previous version until `workflow_published_version` catches up. `scripts/import-workflows.sh` waits for it.
- **Tavily:** there's no Tavily node, so `web_search` is an HTTP Request tool with a Header Auth credential.
- **`itemMatching(i)`:** returns the linked item, but its `.index` is undefined. Match on the item's JSON instead.
- **Empty vector search:** a PGVector load with no results outputs nothing, and the next node never runs. Turn on `alwaysOutputData` so an empty profile can still answer with a warning.
- **Whole documents in pgvector:** the Default Data Loader always splits. To store a letter whole, give it a Recursive Character Text Splitter with a chunk size larger than any letter (20000).
- **Postgres Chat Memory v1.4:** set `sessionIdType: customKey` to use the chat's `sessionId` from an earlier node.
- **Execute Workflow and errors:** set `onError: continueRegularOutput` on a call whose failure mustn't stop the parent (30 Logger). Inside the sub-workflow, the Google Sheets node's error output returns `logged: false`.
- **Google Sheets append:** with `autoMapInputData`, the JSON keys must match the header row. `handlingExtraData: insertInNewColumn` adds a missing header instead of failing.
- **Tests and long runs:** Node's `fetch` gives up after 5 minutes and could hang forever while n8n restarts. The test helpers use `node:http` with explicit timeouts.
