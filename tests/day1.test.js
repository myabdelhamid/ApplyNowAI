const test = require('node:test');
const assert = require('node:assert/strict');
const { chat, sql, newSessionId } = require('./helpers/n8n');

test('chat page answers a simple question', async () => {
  const reply = await chat('How many questions should I prepare to ask an interviewer? Answer in one short sentence.', newSessionId());
  assert.doesNotMatch(reply, /I can only help with job applications/);
  assert.ok(reply.length > 0);
});

test('chat runs the published workflow version', async () => {
  await chat('Say ok.', newSessionId());
  const [run] = await sql(`select d."workflowVersionId" as ran, w."activeVersionId" as published
    from execution_entity e
    join execution_data d on d."executionId" = e.id
    join workflow_entity w on w.id = e."workflowId"
    where e."workflowId" = 'apOrchestrator01' order by e.id desc limit 1`);
  assert.equal(run.ran, run.published);
});

test('profile_docs exists', async () => {
  const rows = await sql("select to_regclass('public.profile_docs')::text as name");
  assert.equal(rows[0].name, 'profile_docs');
});

test('app_sessions has the design columns', async () => {
  const rows = await sql("select column_name from information_schema.columns where table_name = 'app_sessions'");
  const columns = rows.map((row) => row.column_name);
  for (const column of ['session_id', 'posting_url', 'brief', 'draft', 'review', 'revisions', 'review_history', 'approved_at', 'updated_at']) {
    assert.ok(columns.includes(column), `missing ${column}`);
  }
});
