// Public demo mode: approve saves nothing, and a daily cap limits every chat message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql, sqlRun, withEnv } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');
const q = (text) => `'${String(text).replaceAll("'", "''")}'`;
const demo = (limit, fn) => withEnv({ APPLYPILOT_PUBLIC_DEMO: 'true', APPLYPILOT_DAILY_MESSAGE_LIMIT: String(limit) }, fn);
const used = async () => (await sql('select count(*)::int as n from demo_messages'))[0].n;

test.beforeEach(() => sqlRun('delete from demo_messages'));
test.after(() => sqlRun('delete from demo_messages'));

test('approve is turned off in the public demo', async () => {
  // A session with a clean draft, which approve would normally store.
  const id = newSessionId();
  await sqlRun(`insert into app_sessions (session_id, draft, review) values (${q(id)},
    '{"cover_letter": "Dear team, this is a demo letter. Kind regards, John Doe"}', '{"fabricated_claims": []}')`);
  const reply = await demo(0, () => chat('approve', id));
  assert.match(reply, /turned off in the public demo/);
  const rows = await sql(`select 1 from applypilot_profile where metadata->>'source' = 'approved' and metadata->>'session_id' = ${q(id)}`);
  assert.equal(rows.length, 0, 'demo stored an approved letter');
});

test('daily limit blocks new postings', async () => {
  await sqlRun("insert into demo_messages (session_id) values ('test-a'), ('test-b')");
  await demo(2, async () => {
    const started = Date.now();
    const reply = await chat(posting('en_engineer.txt'), newSessionId());
    assert.match(reply, /today's limit of 2 messages/);
    assert.doesNotMatch(reply, /## Cover letter/);
    assert.ok(Date.now() - started < 30000, 'a blocked message should not run the agents');
  });
});

test('daily limit blocks follow-ups too', async () => {
  const id = newSessionId();
  await demo(1, async () => {
    const first = await chat('Make it shorter', id);
    assert.doesNotMatch(first, /today's limit/);
    const second = await chat('Make it shorter', id);
    assert.match(second, /today's limit of 1 messages/);
  });
});

test('messages under the limit are counted', async () => {
  await demo(5, () => chat('Say ok.', newSessionId()));
  assert.equal(await used(), 1);
});
