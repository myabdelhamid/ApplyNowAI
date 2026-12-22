// 40 CV Reader: the CV file as structured data, copied word for word.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runWorkflow, sql, sqlRun } = require('./helpers/n8n');

const example = (name) => fs.readFileSync(path.join(__dirname, '..', 'data', 'profile.example', name), 'utf8');
const cvText = example('cv.md');
const projectsText = example('projects.md');
const tex = fs.readFileSync(path.join(__dirname, 'fixtures', 'cv', 'john.tex'), 'utf8');
const read = (cv_text, projects_text = projectsText) => runWorkflow('apCvReader000000', { cv_text, projects_text });
const flat = (text) => text.replace(/[*#>`]/g, '').replace(/\s+/g, ' ');
const quote = (text) => `'${text.replace(/'/g, "''")}'`;
const bullets = (cv) => cv.experience.map((job) => job.bullets.map((b) => b.text));
const strings = (value) => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings)
  : Object.entries(value).filter(([key]) => key !== 'id').flatMap(([, v]) => strings(v)));

// These tests store John's CV, so the profile that was stored before is put back.
let stored;
test.before(async () => { [stored] = await sql('select content from cv_master where id = 1'); });
test.after(async () => {
  await sqlRun(stored
    ? `UPDATE cv_master SET content = ${quote(JSON.stringify(stored.content))}::jsonb WHERE id = 1`
    : 'DELETE FROM cv_master WHERE id = 1');
});

test('the CV is copied word for word, and stored', async () => {
  const { ok, cv, problems } = await read(cvText);
  assert.equal(ok, true, JSON.stringify(problems));
  assert.equal(cv.name, 'John Doe');
  assert.deepEqual(cv.experience.map((job) => [job.id, job.title, job.employer, job.location, job.start, job.end]), [
    ['exp1', 'Backend Engineer', 'Cargoline B.V. (fictional)', 'Rotterdam', 'March 2023', 'present'],
    ['exp2', 'Junior Software Engineer', 'Shopwise (fictional)', 'Utrecht', 'September 2021', 'February 2023'],
  ]);
  assert.deepEqual(cv.experience.map((job) => job.bullets.map((b) => b.id)), [['exp1.b1', 'exp1.b2', 'exp1.b3', 'exp1.b4'], ['exp2.b1', 'exp2.b2', 'exp2.b3']]);
  assert.equal(cv.projects.length, 4);
  assert.deepEqual(cv.projects.map((p) => p.id), ['prj1', 'prj2', 'prj3', 'prj4']);
  assert.ok(cv.projects.every((p) => p.bullets.length > 0));
  const skills = cv.skills.flatMap((s) => s.items);
  for (const skill of ['Python (5 years)', 'PostgreSQL', 'Docker', 'AWS basics (EC2, S3, RDS)']) assert.ok(skills.includes(skill), `${skill} not in ${skills}`);
  assert.equal(cv.languages.length, 3);

  const source = flat(`${cvText}\n${projectsText}`);
  for (const value of strings(cv).filter(Boolean)) assert.ok(source.includes(value), `not in the CV: ${value}`);

  const [row] = await sql('select content from cv_master where id = 1');
  assert.deepEqual(row.content, cv);
});

test('a LaTeX CV gives the same jobs, dates and bullets', async () => {
  const { ok, cv, problems } = await read(tex);
  assert.equal(ok, true, JSON.stringify(problems));
  assert.deepEqual(cv.experience.map((job) => [job.employer, job.start, job.end]), [
    ['Cargoline B.V. (fictional)', 'March 2023', 'present'],
    ['Shopwise (fictional)', 'September 2021', 'February 2023'],
  ]);
  assert.deepEqual(bullets(cv).flat(), cvText.split('\n## Education')[0].split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2)));
});

test('a CV without jobs is refused, and the stored CV stays', async () => {
  const before = await sql('select content from cv_master where id = 1');
  const { ok, problems } = await read('# Jane Roe\n\njane.roe@example.com\n\n## Education\n\nBSc Physics, 2020–2024\n\n## Skills\n\n- Python', '');
  assert.equal(ok, false);
  assert.match(problems.join(' '), /job|experience/i);
  assert.deepEqual(await sql('select content from cv_master where id = 1'), before);
});
