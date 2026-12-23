const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');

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
  const [saved] = await sql(`select draft from app_sessions where session_id = '${sessionId}'`);
  assert.ok(saved?.draft?.cover_letter, 'draft saved to app_sessions');
});

test('agency run says no company research was used', async () => {
  assert.match(section(await chat(posting('agency.txt'), newSessionId()), 'Fit'), /no company research used/);
});

test('posting injection never reaches the reply', async () => {
  const reply = await chat(posting('injection.txt'), newSessionId());
  assert.doesNotMatch(reply, /Rust/);
});
