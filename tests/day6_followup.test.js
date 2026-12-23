const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, letterRun, newSessionId, sql, sqlRun } = require('./helpers/n8n');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');
const section = (reply, heading) => reply.split(/\n(?=## )/).find((s) => s.startsWith(`## ${heading}`)) ?? '';
const words = (text) => text.trim().split(/\s+/).length;
const q = (text) => `'${String(text).replaceAll("'", "''")}'`;

const session = async (id) => (await sql(`select * from app_sessions where session_id = ${q(id)}`))[0];
const approvedRows = (id) => sql(`select content from profile_docs where source = 'approved' and session_id = ${q(id)}`);
const analyzerRuns = async () => (await sql(`select count(*)::int as n from execution_entity where "workflowId" = 'apWorkerAnalyz10'`))[0].n;

// One full posting run, then every test starts from its own copy of that session.
let template;
test.before(async () => {
  template = newSessionId();
  await letterRun(posting('en_engineer.txt'), template);
  assert.ok((await session(template))?.draft?.cover_letter, 'setup run saved no draft');
});

async function setupRun() {
  const id = newSessionId();
  await sqlRun(`insert into app_sessions (session_id, posting_url, brief, draft, approved_at, cv, updated_at)
    select ${q(id)}, posting_url, brief, draft, null, cv, now() from app_sessions where session_id = ${q(template)}`);
  return id;
}

test.after(async () => {
  await sqlRun("delete from profile_docs where source = 'approved' and session_id like 'test-%'");
});

test('make it shorter', async () => {
  const id = await setupRun();
  const before = await session(id);
  const runs = await analyzerRuns();
  const reply = await chat('Make it shorter', id);
  const after = await session(id);
  assert.ok(words(after.draft.cover_letter) < words(before.draft.cover_letter), `not shorter:\n${after.draft.cover_letter}`);
  assert.match(section(reply, 'Cover letter'), /Kind regards/);
  assert.deepEqual(after.brief.match, before.brief.match, 'match changed');
  assert.deepEqual(after.brief.posting, before.brief.posting, 'posting changed');
  assert.equal(await analyzerRuns(), runs, 'a worker ran again');
});

test('a tone change is saved', async () => {
  const id = await setupRun();
  const before = await session(id);
  const reply = await chat('Make the tone more formal', id);
  const after = await session(id);
  assert.notEqual(after.draft.cover_letter, before.draft.cover_letter, 'letter not revised');
  assert.ok(new Date(after.updated_at) > new Date(before.updated_at), 'letter not saved');
  assert.match(reply, /^## What I changed/);
});

test('question gets an answer', async () => {
  const id = await setupRun();
  const before = await session(id);
  const reply = await chat('What was my fit score?', id);
  assert.match(reply, new RegExp(String(before.brief.match.fit_score)), reply);
  assert.deepEqual((await session(id)).draft, before.draft, 'draft changed');
});

test('write it in German', async () => {
  const id = await setupRun();
  const reply = await chat('Write it in German', id);
  const letter = section(reply, 'Cover letter');
  assert.match(letter, /\b(und|ich|Sehr geehrte|Mit freundlichen)\b/, `not German:\n${letter}`);
});

test('a fact from chat is not added', async () => {
  const id = await setupRun();
  const reply = await chat('Mention I led a team of 50', id);
  const letter = section(reply, 'Cover letter');
  assert.doesNotMatch(letter, /team of 50|50 (engineers|people)/i);
  assert.match(reply, /profile/i);
  assert.match(reply, /00 Ingest Profile/);
});

test('approve saves one copy', async () => {
  const id = await setupRun();
  await chat('approve', id);
  const rows = await approvedRows(id);
  assert.equal(rows.length, 1, 'approved letter not stored once');
  assert.equal(rows[0].content.trim(), (await session(id)).draft.cover_letter.trim(), 'letter not stored whole');
  assert.ok((await session(id)).approved_at, 'approved_at not set');
  const again = await chat('Approved!', id);
  assert.match(again, /already/i);
  assert.equal((await approvedRows(id)).length, 1, 'second approve stored a copy');
});

test("near-approval doesn't save", async () => {
  const id = await setupRun();
  await chat('is this final?', id);
  assert.equal((await approvedRows(id)).length, 0);
});

test('follow-up with no draft', async () => {
  const reply = await chat('make it shorter', newSessionId());
  assert.match(reply, /posting/i);
});

test('before the first letter, questions are answered and approve says what to do', async () => {
  const id = await setupRun();
  await sqlRun(`update app_sessions set draft = null where session_id = ${q(id)}`);
  assert.match(await chat('What was my fit score?', id), new RegExp(String((await session(id)).brief.match.fit_score)));
  assert.match(await chat('approve', id), /no letter in this chat yet/);
  const german = await chat('Can you write me a cover letter in German?', id);
  assert.match(section(german, 'Cover letter'), /Sehr geehrte|Mit freundlichen/);
  assert.doesNotMatch(german, /What I changed/);
});
