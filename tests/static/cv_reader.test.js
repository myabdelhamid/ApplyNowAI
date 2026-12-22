// The code in 00 Ingest Profile and 40 CV Reader, without n8n or a model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workflow = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', file), 'utf8'));
const code = (file, name) => workflow(file).nodes.find((n) => n.name === name).parameters.jsCode;
const run = (source, globals) => new Function(...Object.keys(globals), source)(...Object.values(globals));

const tag = (files) => run(code('00_ingest_profile.json', 'Tag Documents'), {
  $input: { all: () => files.map((f) => ({ binary: { data: { directory: path.dirname(f), fileName: path.basename(f) } } })) },
}).map((item) => [item.json.title, item.json.doc_type]);

const check = (output, source) => run(code('40_cv_reader.json', 'Check and Number'), {
  $json: { output: { name: 'Jo Roe', headline: '', contact: [], summary: '', experience: [], projects: [], skills: [], education: [], certifications: [], languages: [], ...output } },
  $: () => ({ first: () => ({ json: { source } }) }),
})[0].json;
const job = { title: 'Engineer', employer: 'Acme', location: '', start: '2020', end: '2021', bullets: ['Built things.'] };
const SOURCE = 'Jo Roe\nEngineer, Acme, 2020 – 2021\n- Built things.\n- Used JavaScript and C++ — daily.';

test('cv.tex is used instead of cv.md when both exist', () => {
  assert.deepEqual(tag(['/data/profile/cv.md', '/data/profile/cv.tex', '/data/profile/projects.md', '/data/profile/past_letters/a.md']),
    [['cv', 'cv'], ['projects', 'project'], ['a', 'past_letter']]);
  assert.deepEqual(tag(['/data/profile/cv.md', '/data/profile/projects.md']), [['cv', 'cv'], ['projects', 'project']]);
});

test('values that are not in the CV are removed and listed', () => {
  const r = check({
    experience: [{ ...job, location: 'Paris', bullets: ['Built things.', 'Led 40 people.'] }],
    skills: [{ group: '', items: ['JavaScript', 'Java', 'C', 'C++'] }],
  }, SOURCE);
  assert.equal(r.ok, true);
  assert.deepEqual(r.cv.experience[0].bullets, [{ id: 'exp1.b1', text: 'Built things.' }]);
  assert.equal(r.cv.experience[0].location, '');
  assert.deepEqual(r.cv.skills[0].items, ['JavaScript', 'C++']);
  for (const gone of ['Paris', 'Led 40 people.', '"Java"', '"C"']) assert.ok(r.problems.join('\n').includes(gone), `${gone} not in ${r.problems}`);
});

test('the wording and dashes come from the CV, not from the model', () => {
  const r = check({ experience: [{ ...job, bullets: ['Used JavaScript and C++ - daily.'] }] }, SOURCE);
  assert.equal(r.cv.experience[0].bullets[0].text, 'Used JavaScript and C++ — daily.');
});

test('a job whose title or employer is wrong stops the import', () => {
  const r = check({ experience: [{ ...job, employer: 'Globex' }] }, SOURCE);
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /Globex/);
});

test('00 and 40 clean LaTeX in the same way', () => {
  const helper = (source) => source.match(/\/\/ LaTeX to plain text[\s\S]*?\n}\n/)?.[0];
  assert.ok(helper(code('40_cv_reader.json', 'Plain Text')));
  assert.equal(helper(code('00_ingest_profile.json', 'Plain Text')), helper(code('40_cv_reader.json', 'Plain Text')));
});

test('accents are joined and invisible characters removed before the CV is read', () => {
  const node = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', '40_cv_reader.json'), 'utf8')).nodes.find((n) => n.name === 'Plain Text');
  const out = new Function('$json', node.parameters.jsCode)({ cv_text: 'Cafe\u0301 ser\u00advice\u200b', projects_text: '' })[0].json;
  assert.equal(out.cv, 'Café service');
});
