const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, letterRun, newSessionId, runWorkflow, withEnv } = require('./helpers/n8n');

// CI has no Google Sheet: its credential needs a person to sign in with Google.
const skip = process.env.APPLYPILOT_NO_SHEET ? 'no Google Sheet (APPLYPILOT_NO_SHEET is set)' : false;

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');

// Reads the Applications tab through the test-only workflow 97.
const rows = async () => (await runWorkflow('apTestSheetRow097', { mode: 'read' })).rows;
const rowsFor = async (session) => (await rows()).filter((r) => r.Session === session);

test('logs a row', { skip }, async () => {
  const session = newSessionId();
  const out = await runWorkflow('apLoggerSheet030', {
    company: 'Logger Test GmbH', role: 'Backend Engineer', url: 'https://example.com/job',
    fit_score: 72, review_passed: true, revisions: 1, session,
  });
  assert.equal(out.logged, true, JSON.stringify(out));
  const [row, ...extra] = await rowsFor(session);
  assert.equal(extra.length, 0, 'more than one row');
  assert.equal(row.Company, 'Logger Test GmbH');
  assert.equal(row.Role, 'Backend Engineer');
  assert.equal(row.URL, 'https://example.com/job');
  assert.equal(String(row['Fit score']), '72');
  assert.equal(row['Review passed'], 'yes');
  assert.equal(String(row.Revisions), '1');
  assert.equal(row.Status, 'Drafted');
  assert.match(String(row.Date), /^\d{4}-\d{2}-\d{2}$/);
});

test('the first letter logs one row, and later ones add none', { skip }, async () => {
  const session = newSessionId();
  await chat(posting('en_engineer.txt'), session);
  assert.equal((await rowsFor(session)).length, 0, 'logged before there was a letter');
  await chat('none', session);
  await chat('Write a cover letter', session);
  assert.equal((await rowsFor(session)).length, 1, 'the first letter did not log one row');
  await chat('Make it shorter', session);
  await chat('Write a cover letter', session);
  assert.equal((await rowsFor(session)).length, 1, 'follow-up added a row');
});

test("sheet failure doesn't lose the result", { skip }, async () => {
  const session = newSessionId();
  const reply = await withEnv({ APPLYPILOT_SHEET_ID: 'bad-sheet-id-for-test' }, () => letterRun(posting('en_engineer.txt'), session));
  assert.match(reply, /## Cover letter/);
  assert.equal((await rowsFor(session)).length, 0);
});

test('non-posting long text', { skip }, async () => {
  const session = newSessionId();
  const weather = 'The weather this week has been unusually mild for the season. '.repeat(9);
  assert.ok(weather.length >= 500);
  const reply = await chat(weather, session);
  assert.match(reply, /posting/i);
  assert.doesNotMatch(reply, /## Cover letter/);
  assert.equal((await rowsFor(session)).length, 0);
});
