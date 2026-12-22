const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');

// Runs a posting and returns the saved Brief. The reply doesn't show the plan, so the results prove which steps ran.
async function runPosting(name) {
  const sessionId = newSessionId();
  await chat(posting(name), sessionId);
  const [saved] = await sql(`select brief from app_sessions where session_id = '${sessionId}'`);
  return saved.brief;
}

test('runs all planned steps', async () => {
  const brief = await runPosting('en_engineer.txt');
  assert.match(brief.posting.company, /Northwind/);
  assert.equal(typeof brief.company.research_available, 'boolean');
  assert.ok(Array.isArray(brief.match.matched) && Array.isArray(brief.match.gaps));
  // Only compact results travel on: no raw posting text or search results.
  assert.deepEqual(Object.keys(brief).sort(), ['company', 'match', 'posting', 'user_prefs']);
  assert.ok(!JSON.stringify(brief).includes('Our platform team in Rotterdam is hiring'), 'raw posting text leaked into the brief');
});

test('agency skips research', async () => {
  const brief = await runPosting('agency.txt');
  assert.equal(brief.company.research_available, false);
  assert.ok(Array.isArray(brief.match.matched), 'match_cv still runs');
});
