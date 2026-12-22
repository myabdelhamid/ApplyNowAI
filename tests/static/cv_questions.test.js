// The code of 41 CV Questions, with stand-ins for the model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cv = require('../fixtures/cv/john_master.json');
const full = require('../fixtures/cv/full_match.json');

const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', '41_cv_questions.json'), 'utf8'));
const code = (name) => workflow.nodes.find((n) => n.name === name).parameters.jsCode;
const run = (name, json, nodes = {}) => new Function('$json', '$', code(name))(json, (n) => ({ first: () => ({ json: nodes[n] }) }))[0].json;

// split(text) gives the model's skills for one gap or keyword, or null when it leaves it out.
function questions({ posting, match }, split = (text) => [{ skill: text, kind: 'skill' }]) {
  const input = { posting, match, cv, session_id: 's' };
  const collected = run('Collect Gaps', input);
  const items = collected.items.map((i) => ({ id: i.id, skills: split(i.text) })).filter((i) => i.skills);
  return run('Build Questions', { output: { items } }, { 'When Executed by Another Workflow': input, 'Collect Gaps': collected });
}
const plus = (change) => {
  const copy = structuredClone(full);
  change(copy);
  return copy;
};

test('nothing is asked when the CV covers everything (C2)', () => {
  const r = questions(full);
  assert.deepEqual([r.missing, r.questions, r.next], [[], [], 'tailor']);
});

test('a gap that no answer can settle is listed, and nothing is asked (C2)', () => {
  const r = questions(plus((x) => { x.posting.must_have.push("Master's degree"); x.match.gaps.push("Master's degree"); }), (skill) => [{ skill, kind: 'degree' }]);
  assert.deepEqual([r.missing, r.next, r.not_askable], [[], 'tailor', ["Master's degree"]]);
});

test('more years with a skill the CV has is a gap, not a question', () => {
  const gap = '8+ years of Python';
  const r = questions(plus((x) => { x.posting.must_have.push(gap); x.match.gaps.push(gap); }), () => [{ skill: 'Python', kind: 'skill' }, { skill: '8+ years', kind: 'years' }]);
  assert.deepEqual([r.next, r.not_askable], ['tailor', [gap]]);
});

test('anything the model leaves out is asked about (C1, C2)', () => {
  const r = questions(plus((x) => x.posting.keywords.push('Kafka')), () => null);
  assert.equal(r.next, 'ask');
  assert.deepEqual(r.questions.map((q) => q.skill), ['Kafka']);
});

test('keywords match whole words, in singular and plural (C1)', () => {
  const r = questions(plus((x) => x.posting.keywords.push('Java', 'rest apis', 'Github-Actions', 'C')));
  assert.deepEqual(r.questions.map((q) => q.skill), ['Java', 'C']);
});

test('the company, the job title and the location are not skills', () => {
  const r = questions(plus((x) => x.posting.keywords.push('Northwind Logistics', 'Backend Engineer', 'Rotterdam')));
  assert.deepEqual([r.questions, r.not_askable, r.next], [[], [], 'tailor']);
});

test('a skill in the job title is still asked about, the title itself is not', () => {
  const r = questions(plus((x) => { x.posting.role_title = 'Senior Salesforce Developer'; x.posting.keywords.push('Salesforce', 'Salesforce Developer'); }));
  assert.deepEqual(r.questions.map((q) => q.skill), ['Salesforce']);
});

// The skills asked about when the posting has this job title and these extra keywords.
const askedFor = (role_title, keywords, change = () => {}) => questions(plus((x) => { x.posting.role_title = role_title; x.posting.keywords.push(...keywords); change(x); })).questions.map((q) => q.skill);

test('skills in many kinds of job titles are asked about, the titles are not', () => {
  for (const [title, skill, name] of [
    ['C# Developer', 'C#', 'C# Developer'],
    ['Go Engineer (m/f/d)', 'Go', 'Go Engineer'],
    ['Power BI Analyst', 'Power BI', 'Power BI Analyst'],
    ['Senior Machine Learning Engineer', 'Machine Learning', 'Machine Learning Engineer'],
    ['SAP Consultant', 'SAP', 'Consultant'],
    ['Kubernetes Administrator', 'Kubernetes', 'Kubernetes Administrator'],
    ['Java Softwareentwicklerin (m/w/d)', 'Java', 'Softwareentwicklerin'],
  ]) assert.deepEqual(askedFor(title, [skill, name]), [skill], title);
});

test('the whole job title is never a skill, even when it ends in one', () => {
  for (const title of ['Backend Engineer (Kafka)', 'Engineering Manager, Payments', 'Nurse']) assert.deepEqual(askedFor(title, [title]), [], title);
});

test('a skill from the job title that is in the CV is not asked about', () => {
  assert.deepEqual(askedFor('Python Developer', ['Python', 'Python Developer']), []);
});

test('a skill in both the job title and the requirements is asked about once', () => {
  assert.deepEqual(askedFor('Kafka Engineer', ['Kafka'], (x) => { x.posting.must_have.push('Kafka'); x.match.gaps.push('Kafka'); }), ['Kafka']);
});

test('the company and the city are still skipped next to a skill in the title', () => {
  assert.deepEqual(askedFor('Salesforce Developer', ['Northwind Logistics', 'Rotterdam', 'Salesforce']), ['Salesforce']);
});

test('a short name is not found inside a sentence', () => {
  const base = plus((x) => x.posting.keywords.push('Go'));
  const input = { ...base, posting: { ...base.posting } };
  const collected = run('Collect Gaps', { ...input, cv: { ...cv, summary: 'I like to go live early.' } });
  assert.deepEqual(collected.items.map((i) => i.text), ['Go']);
});

test('42 CV Tailor runs only when nothing is missing, and gets no answers (C2)', () => {
  const next = (name, out) => workflow.connections[name].main[out].map((l) => l.node);
  assert.deepEqual(next('Nothing Missing?', 0), ['Tailor Input']);
  assert.deepEqual(next('Nothing Missing?', 1), ['Questions Result']);
  const input = { ...full, cv, session_id: 's' };
  const sent = run('Tailor Input', { not_askable: ['A degree'] }, { 'When Executed by Another Workflow': input });
  assert.deepEqual(sent, { posting: full.posting, match: full.match, cv, session_id: 's', questions: [], message: '', not_askable: ['A degree'], not_asked: [] });
});

test('names with # and + work: C# is not C++ or C', () => {
  const r = questions(plus((x) => x.posting.keywords.push('C#', 'F#', 'C++')));
  assert.deepEqual(r.questions.map((q) => q.skill), ['C#', 'F#', 'C++']);
  const collected = run('Collect Gaps', { ...plus((x) => x.posting.keywords.push('C#', 'C++')), cv: { ...cv, summary: 'Built C# apps.' } });
  assert.deepEqual(collected.items.map((i) => i.text), ['C++']);
});

test('a requirement that no yes can settle completely is marked (C13)', () => {
  const both = "Master's degree and experience with Kafka";
  const split = (text) => (text === both ? [{ skill: "Master's degree", kind: 'degree' }, { skill: 'Kafka', kind: 'skill' }] : [{ skill: text, kind: 'skill' }]);
  // Kafka is asked for another requirement first, so the mark can't depend on the question.
  const r = questions(plus((x) => { x.posting.must_have.push('Kafka', both); x.match.gaps.push('Kafka', both); }), split);
  assert.deepEqual(r.questions.map((q) => q.skill), ['Kafka']);
  assert.deepEqual(r.still_open, [both]);
});

test('a requirement with a skill over the limit is marked, unless one of them is enough (C13)', () => {
  const nine = Array.from({ length: 9 }, (_, i) => `Skill${i}`);
  const split = (text) => text.replace('Knowledge of ', '').split(/ and | or /).map((skill) => ({ skill, kind: 'skill' }));
  const ask = (gap) => questions(plus((x) => { x.posting.must_have.push(...nine, gap); x.match.gaps.push(...nine, gap); }), split);
  assert.deepEqual(ask('Knowledge of Kafka and Helm').still_open, ['Knowledge of Kafka and Helm']);
  assert.deepEqual(ask('Knowledge of Kafka or Helm').still_open, []);
});
