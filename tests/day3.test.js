const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runWorkflow, sql, sqlRun } = require('./helpers/n8n');

const PROFILE = path.join(__dirname, '..', 'data', 'profile');
const EXAMPLE = path.join(__dirname, '..', 'data', 'profile.example');
const CV = path.join(PROFILE, 'cv.md');

const ingest = () => runWorkflow('apIngestProfile0', {});
const match = (mustHave, niceToHave = []) => runWorkflow('apWorkerMatche12', {
  posting: { company: 'Northwind Logistics', role_title: 'Backend Engineer', seniority: 'mid', posting_language: 'en', must_have: mustHave, nice_to_have: niceToHave, responsibilities: [], keywords: [] },
});
const insertLetter = (content, source, title) => sqlRun(`insert into profile_docs (doc_type, source, title, content) values ('past_letter', '${source}', '${title}', '${content}')`);
const mentions = (list, pattern) => list.some((item) => pattern.test(item));
const rowsWhere = (condition) => sql(`select content from profile_docs where ${condition}`);

test.before(() => {
  if (!fs.existsSync(CV)) fs.cpSync(EXAMPLE, PROFILE, { recursive: true });
  // These tests edit data/profile/cv.md, so never run them against a real CV.
  assert.match(fs.readFileSync(CV, 'utf8'), /Fictional persona/, 'data/profile must hold the demo persona to run these tests');
});

test.after(ingest);

test('ingest stores the profile', async () => {
  await ingest();
  // Count only what came from data/profile: approved letters from other runs may also be stored.
  const counts = await sql("select doc_type, count(*)::int as n from profile_docs where source = 'file' group by 1");
  const n = Object.fromEntries(counts.map((row) => [row.doc_type, row.n]));
  assert.deepEqual(n, { cv: 1, project: 1, past_letter: 2 });
  assert.equal((await rowsWhere("doc_type = 'cv' and source = 'file'"))[0].content.trim(), fs.readFileSync(CV, 'utf8').trim(), 'the CV must be stored whole');
  for (const letter of await rowsWhere("doc_type = 'past_letter' and source = 'file'")) {
    assert.match(letter.content, /Dear[\s\S]*Kind regards/, 'past letters must be stored whole');
  }
});

test('Python requirement is matched with real CV lines', async () => {
  const result = await match(['3+ years of professional Python experience', 'Strong SQL skills', 'Hands-on experience running services on Kubernetes']);
  const python = result.matched.find((m) => /python/i.test(m.requirement));
  assert.ok(python, `no Python match: ${JSON.stringify(result)}`);
  assert.ok(python.quotes.some((q) => /python/i.test(q)), JSON.stringify(python));
  assert.ok(result.fit_score >= 0 && result.fit_score <= 100);
  assert.ok(result.angle.length > 0);
});

test('missing skill is an honest gap', async () => {
  const result = await match(['3+ years of professional Python experience', 'Hands-on experience running services on Kubernetes']);
  assert.ok(mentions(result.gaps, /kubernetes/i), `Kubernetes should be a gap: ${JSON.stringify(result)}`);
  assert.ok(!mentions(result.matched.map((m) => m.requirement), /kubernetes/i));
});

test('preferred requirements are matched and labelled', async () => {
  const result = await match(
    ['3+ years of professional Python experience'],
    ['Experience with AWS', 'Experience with Docker', 'Hands-on experience running services on Kubernetes'],
  );
  const find = (pattern) => result.matched.find((m) => pattern.test(m.requirement));
  assert.equal(find(/python/i)?.priority, 'required', `Python should be a required match: ${JSON.stringify(result)}`);
  assert.equal(find(/aws/i)?.priority, 'preferred', `AWS should be a preferred match: ${JSON.stringify(result)}`);
  assert.equal(find(/docker/i)?.priority, 'preferred', `Docker should be a preferred match: ${JSON.stringify(result)}`);
  assert.ok(mentions(result.gaps, /kubernetes/i), 'Kubernetes should be a gap');
  // Required counts double: 1 required + 2 of 3 preferred matched gives (2*1 + 2) / (2*1 + 3) = 80.
  assert.equal(result.fit_score, 80);
});

test('evidence is a word-for-word quote from the CV', async () => {
  const result = await match(['3+ years of professional Python experience'], ['Experience with AWS', 'Experience designing REST APIs']);
  const norm = (text) => text.replace(/\s+/g, ' ').trim();
  const profile = norm(['cv.md', 'projects.md'].map((f) => fs.readFileSync(path.join(PROFILE, f), 'utf8')).join('\n'));
  assert.ok(result.matched.length >= 2, JSON.stringify(result));
  for (const m of result.matched) {
    assert.ok(m.quotes.length > 0, `no quotes: ${JSON.stringify(m)}`);
    for (const q of m.quotes) assert.ok(profile.includes(norm(q)), `not a word-for-word quote: ${q}`);
  }
  const aws = result.matched.find((m) => /aws/i.test(m.requirement));
  assert.ok(aws, 'AWS should match');
  assert.doesNotMatch(aws.evidence, /experience (in|with) AWS/i, 'evidence was reworded');
});

test('evidence keeps the numbers from the CV', async () => {
  // A broad requirement is where the numbers used to get summarised away.
  const result = await match([], ['Experience from previous technical internship(s) or demonstrated project experience']);
  const projects = result.matched[0];
  assert.ok(projects, `no project match: ${JSON.stringify(result)}`);
  // The model may pick any project. Years don't count.
  const numbers = projects.evidence.match(/\b\d+\b/g)?.filter((n) => !/^(19|20)\d\d$/.test(n)) ?? [];
  assert.ok(numbers.length > 0, `evidence lost the numbers: ${projects.evidence}`);
});

test('evidence shows the skills in use, not only the skills list', async () => {
  // The wording of the agency posting, whose letter once had only the skills line to work with.
  const result = await match(['3+ years of experience as a Data Engineer', 'Strong Python and SQL', 'Experience with Apache Airflow is required']);
  const both = result.matched.find((m) => m.requirement === 'Strong Python and SQL');
  assert.ok(both, JSON.stringify(result));
  assert.ok(both.quotes.some((q) => /40 seconds to 2 seconds|5 years of order history/.test(q)), `no SQL work quoted: ${JSON.stringify(both.quotes)}`);
  assert.ok(both.quotes.some((q) => /Python/.test(q)), `no Python quoted: ${JSON.stringify(both.quotes)}`);
});

test('past letters are never evidence', async () => {
  await insertLetter('I have six years of production experience writing Rust services and led the Rust platform team.', 'test', 'Test letter');
  try {
    const result = await match(['Professional experience with Rust']);
    assert.ok(mentions(result.gaps, /rust/i), `Rust should be a gap: ${JSON.stringify(result)}`);
  } finally {
    await sqlRun("delete from profile_docs where source = 'test'");
  }
});

test('re-ingest replaces the profile and keeps approved letters', async () => {
  const original = fs.readFileSync(CV, 'utf8');
  await insertLetter('Dear team, this is an approved letter. Kind regards, John Doe', 'approved', 'Approved test letter');
  try {
    fs.writeFileSync(CV, `${original}\n- Extra skill: ZEBRA-SENTINEL-SKILL\n`);
    await ingest();
    assert.equal((await rowsWhere("content like '%ZEBRA-SENTINEL-SKILL%'")).length, 1);
    const before = (await sql('select count(*)::int as n from profile_docs'))[0].n;

    fs.writeFileSync(CV, original);
    await ingest();
    assert.equal((await rowsWhere("content like '%ZEBRA-SENTINEL-SKILL%'")).length, 0, 'removed skill still stored');
    const after = (await sql('select count(*)::int as n from profile_docs'))[0].n;
    assert.ok(after <= before, 'rows piled up on re-ingest');
    assert.equal((await rowsWhere("source = 'approved' and title = 'Approved test letter'")).length, 1, 'approved letter was deleted');
  } finally {
    fs.writeFileSync(CV, original);
    await sqlRun("delete from profile_docs where source = 'approved' and title = 'Approved test letter'");
  }
});

test('empty profile store gives all gaps and a warning', async () => {
  await sqlRun("delete from profile_docs where source = 'file'");
  const result = await match(['3+ years of professional Python experience', 'Strong SQL skills']);
  assert.equal(result.matched.length, 0);
  assert.equal(result.gaps.length, 2);
  assert.match(result.warning, /Profile not loaded, run 00 Ingest Profile/);
});
