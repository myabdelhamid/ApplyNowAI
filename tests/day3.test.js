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
const insertDoc = (text, metadata) => runWorkflow('apTestInsertDoc98', { text, ...metadata });
const mentions = (list, pattern) => list.some((item) => pattern.test(item));
const rowsWhere = (condition) => sql(`select text, metadata from applypilot_profile where ${condition}`);

test.before(() => {
  if (!fs.existsSync(CV)) fs.cpSync(EXAMPLE, PROFILE, { recursive: true });
  // These tests edit data/profile/cv.md, so never run them against a real CV.
  assert.match(fs.readFileSync(CV, 'utf8'), /Fictional persona/, 'data/profile must hold the demo persona to run these tests');
});

test.after(ingest);

test('ingest stores the profile', async () => {
  await ingest();
  // Count only what came from data/profile: approved letters from other runs may also be stored.
  const counts = await sql("select metadata->>'doc_type' as doc_type, count(*)::int as n from applypilot_profile where metadata->>'source' = 'file' group by 1");
  const n = Object.fromEntries(counts.map((row) => [row.doc_type, row.n]));
  assert.ok(n.cv >= 2, 'CV should be split into several chunks');
  assert.ok(n.project >= 1);
  assert.equal(n.past_letter, 2);
  for (const letter of await rowsWhere("metadata->>'doc_type' = 'past_letter' and metadata->>'source' = 'file'")) {
    assert.match(letter.text, /Dear[\s\S]*Kind regards/, 'past letters must be stored whole');
  }
});

test('Python requirement is matched with a real CV chunk', async () => {
  const result = await match(['3+ years of professional Python experience', 'Strong SQL skills', 'Hands-on experience running services on Kubernetes']);
  const python = result.matched.find((m) => /python/i.test(m.requirement));
  assert.ok(python, `no Python match: ${JSON.stringify(result)}`);
  assert.ok(python.source_chunks.length > 0);
  for (const source of python.source_chunks) {
    const chunk = await sql(`select 1 from applypilot_profile where text = '${source.replaceAll("'", "''")}'`);
    assert.equal(chunk.length, 1, 'every source chunk must be a stored chunk, word for word');
  }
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
  assert.ok(result.matched.length >= 2, JSON.stringify(result));
  for (const m of result.matched) {
    assert.ok(m.quotes.length > 0, `no quotes: ${JSON.stringify(m)}`);
    for (const q of m.quotes) assert.ok(m.source_chunks.some((c) => norm(c).includes(norm(q))), `not a word-for-word quote: ${q}`);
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
  // The model may pick any project, so compare with the numbers in the chunk it picked. Headings and years don't count.
  const numbers = (text) => text.replace(/^#.*$/gm, '').match(/\b\d+\b/g)?.filter((n) => !/^(19|20)\d\d$/.test(n)) ?? [];
  const available = projects.source_chunks.flatMap(numbers);
  assert.ok(available.length > 0, `picked a chunk without numbers: ${projects.source_chunks}`);
  assert.ok(numbers(projects.evidence).some((n) => available.includes(n)), `evidence lost the numbers: ${projects.evidence}`);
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
  await insertDoc('I have six years of production experience writing Rust services and led the Rust platform team.', { doc_type: 'past_letter', title: 'Test letter', source: 'test', evidence: 'no' });
  try {
    const result = await match(['Professional experience with Rust']);
    assert.ok(mentions(result.gaps, /rust/i), `Rust should be a gap: ${JSON.stringify(result)}`);
  } finally {
    await sqlRun("delete from applypilot_profile where metadata->>'source' = 'test'");
  }
});

test('re-ingest replaces the profile and keeps approved letters', async () => {
  const original = fs.readFileSync(CV, 'utf8');
  await insertDoc('Dear team, this is an approved letter. Kind regards, John Doe', { doc_type: 'past_letter', title: 'Approved test letter', source: 'approved', evidence: 'no' });
  try {
    fs.writeFileSync(CV, `${original}\n- Extra skill: ZEBRA-SENTINEL-SKILL\n`);
    await ingest();
    assert.equal((await rowsWhere("text like '%ZEBRA-SENTINEL-SKILL%'")).length, 1);
    const before = (await sql('select count(*)::int as n from applypilot_profile'))[0].n;

    fs.writeFileSync(CV, original);
    await ingest();
    assert.equal((await rowsWhere("text like '%ZEBRA-SENTINEL-SKILL%'")).length, 0, 'removed skill still stored');
    const after = (await sql('select count(*)::int as n from applypilot_profile'))[0].n;
    assert.ok(after <= before, 'rows piled up on re-ingest');
    assert.equal((await rowsWhere("metadata->>'source' = 'approved' and metadata->>'title' = 'Approved test letter'")).length, 1, 'approved letter was deleted');
  } finally {
    fs.writeFileSync(CV, original);
    await sqlRun("delete from applypilot_profile where metadata->>'source' = 'approved' and metadata->>'title' = 'Approved test letter'");
  }
});

test('empty profile store gives all gaps and a warning', async () => {
  await sqlRun('delete from applypilot_profile');
  const result = await match(['3+ years of professional Python experience', 'Strong SQL skills']);
  assert.equal(result.matched.length, 0);
  assert.equal(result.gaps.length, 2);
  assert.match(result.warning, /Profile not loaded, run 00 Ingest Profile/);
});
