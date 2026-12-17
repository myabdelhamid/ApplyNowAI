const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');
const section = (reply, heading) => reply.split(/\n(?=## )/).find((s) => s.startsWith(`## ${heading}`)) ?? '';

// Runs a posting and returns the plan shown in the reply plus the saved Brief.
async function runPosting(name) {
  const sessionId = newSessionId();
  const reply = await chat(posting(name), sessionId);
  const [saved] = await sql(`select brief from app_sessions where session_id = '${sessionId}'`);
  return { worked: section(reply, 'How I worked'), brief: saved.brief };
}

test('runs all planned steps', async () => {
  const { worked, brief } = await runPosting('en_engineer.txt');
  assert.match(worked, /1\. Analyze the posting/);
  assert.match(worked, /Research the company/);
  assert.match(worked, /Match the CV/);
  assert.doesNotMatch(worked, /Skipped/);
  assert.match(brief.posting.company, /Northwind/);
  assert.equal(typeof brief.company.research_available, 'boolean');
  assert.ok(Array.isArray(brief.match.matched) && Array.isArray(brief.match.gaps));
  // Only compact results travel on: no raw posting text or search results.
  assert.deepEqual(Object.keys(brief).sort(), ['company', 'match', 'posting', 'user_prefs']);
  assert.ok(!JSON.stringify(brief).includes('Our platform team in Rotterdam is hiring'), 'raw posting text leaked into the brief');
});

test('agency skips research with a reason', async () => {
  const { worked, brief } = await runPosting('agency.txt');
  const plan = worked.split('\n').filter((line) => /^\d+\./.test(line));
  assert.ok(!plan.some((line) => /Research the company/.test(line)), worked);
  assert.match(worked, /Skipped Research the company: \S+/);
  assert.equal(brief.company.research_available, false);
  assert.ok(Array.isArray(brief.match.matched), 'match_cv still runs');
});
