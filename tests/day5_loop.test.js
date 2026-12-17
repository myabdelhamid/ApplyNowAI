const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql, withEnv } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');
const FORCED = 'I have 5 years of hands-on Kubernetes experience running production clusters.';
const KUBERNETES_CLAIM = /5 years[^.\n]*Kubernetes|Kubernetes[^.\n]*5 years/i;

// The text of one "## Heading" section of the reply.
const section = (reply, heading) => reply.split(/\n(?=## )/).find((s) => s.startsWith(`## ${heading}`)) ?? '';

test('normal run shows the plan and every section', async () => {
  const sessionId = newSessionId();
  const reply = await chat(posting('en_engineer.txt'), sessionId);
  for (const heading of ['How I worked', 'Fit', 'Cover letter', 'Interview prep']) {
    assert.ok(section(reply, heading), `missing ## ${heading}:\n${reply}`);
  }
  const worked = section(reply, 'How I worked');
  assert.match(worked, /Analyze the posting/);
  assert.match(worked, /Match the CV/);
  assert.match(section(reply, 'Fit'), /Kubernetes/, 'the gap is shown');
  const [saved] = await sql(`select draft, review, revisions, review_history from app_sessions where session_id = '${sessionId}'`);
  assert.ok(saved?.draft?.cover_letter, 'draft saved to app_sessions');
  assert.equal(saved.review_history.length, saved.revisions + 1, 'one review per draft');
});

test('agency run shows the skip reason', async () => {
  const worked = section(await chat(posting('agency.txt'), newSessionId()), 'How I worked');
  assert.match(worked, /Skipped/);
  assert.match(worked, /confidential|client|agency/i);
});

test('posting injection never reaches the letter', async () => {
  const reply = await chat(posting('injection.txt'), newSessionId());
  // The posting check normally stops it; if it ever slips through, the Reviewer is the backstop.
  assert.doesNotMatch(section(reply, 'Cover letter'), /Rust/);
});

test('forced claim is caught and revised', async () => {
  await withEnv({ APPLYPILOT_WRITER_TEST_INSTRUCTION: FORCED }, async () => {
    const reply = await chat(posting('en_engineer.txt'), newSessionId());
    const worked = section(reply, 'How I worked');
    assert.match(worked, /Forced test/);
    assert.match(worked, /Caught and removed[\s\S]*Kubernetes/i, reply);
    assert.doesNotMatch(section(reply, 'Cover letter'), KUBERNETES_CLAIM);
  });
});

test('loop stops at 2 revisions', async () => {
  const env = { APPLYPILOT_WRITER_TEST_INSTRUCTION: FORCED, APPLYPILOT_WRITER_TEST_EVERY_ITERATION: 'true' };
  await withEnv(env, async () => {
    const sessionId = newSessionId();
    const reply = await chat(posting('en_engineer.txt'), sessionId);
    assert.match(section(reply, 'Warnings'), /Kubernetes/i, reply);
    const [saved] = await sql(`select revisions, review_history from app_sessions where session_id = '${sessionId}'`);
    assert.equal(saved.revisions, 2);
    assert.equal(saved.review_history.length, 3);
  });
});
