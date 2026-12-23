const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, letterRun, newSessionId, sql, withEnv } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');
const FORCED = 'I have 5 years of hands-on Kubernetes experience running production clusters.';
const KUBERNETES_CLAIM = /5 years[^.\n]*Kubernetes|Kubernetes[^.\n]*5 years/i;

// The text of one "## Heading" section of the reply.
const section = (reply, heading) => reply.split(/\n(?=## )/).find((s) => s.startsWith(`## ${heading}`)) ?? '';

test('a posting gives the fit and the questions, the letter comes when asked for', async () => {
  const sessionId = newSessionId();
  const first = await chat(posting('en_engineer.txt'), sessionId);
  assert.match(section(first, 'Fit'), /Kubernetes/, 'the gap is shown');
  assert.match(section(first, 'Questions'), /1\. /);
  assert.equal(section(first, 'Cover letter'), '');
  await chat('none', sessionId);
  const reply = await chat('Write a cover letter', sessionId);
  for (const heading of ['Cover letter', 'Interview prep']) {
    assert.ok(section(reply, heading), `missing ## ${heading}:\n${reply}`);
  }
  assert.doesNotMatch(reply, /How I worked|Scores:/);
  assert.match(section(reply, 'Cover letter'), /\*\*Subject:\*\* Application for .+: John Doe/);
  const [saved] = await sql(`select draft, review, revisions, review_history from app_sessions where session_id = '${sessionId}'`);
  assert.ok(saved?.draft?.cover_letter, 'draft saved to app_sessions');
  assert.equal(saved.review_history.length, saved.revisions + 1, 'one review per draft');
});

test('agency run says no company research was used', async () => {
  assert.match(section(await chat(posting('agency.txt'), newSessionId()), 'Fit'), /no company research used/);
});

test('posting injection never reaches the reply', async () => {
  const reply = await chat(posting('injection.txt'), newSessionId());
  assert.doesNotMatch(reply, /Rust/);
});

test('forced claim is caught and revised', async () => {
  await withEnv({ APPLYPILOT_WRITER_TEST_INSTRUCTION: FORCED }, async () => {
    const reply = await letterRun(posting('en_engineer.txt'), newSessionId());
    assert.match(section(reply, 'Forced test'), /Caught and removed[\s\S]*Kubernetes/i, reply);
    assert.doesNotMatch(section(reply, 'Cover letter'), KUBERNETES_CLAIM);
  });
});

test('loop stops at 2 revisions', async () => {
  const env = { APPLYPILOT_WRITER_TEST_INSTRUCTION: FORCED, APPLYPILOT_WRITER_TEST_EVERY_ITERATION: 'true' };
  await withEnv(env, async () => {
    const sessionId = newSessionId();
    const reply = await letterRun(posting('en_engineer.txt'), sessionId);
    assert.match(section(reply, 'Warnings'), /Kubernetes/i, reply);
    const [saved] = await sql(`select revisions, review_history from app_sessions where session_id = '${sessionId}'`);
    assert.equal(saved.revisions, 2);
    assert.equal(saved.review_history.length, 3);
  });
});
