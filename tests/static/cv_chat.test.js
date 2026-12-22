// How the chat tells "Tailor my CV" and answers apart from postings and follow-ups, and the download link's rules.
// Runs the code of 01 Main Orchestrator and 43 CV File without n8n.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', file), 'utf8'));
const main = load('01_main_orchestrator.json');
const run = (workflow, name, json, nodes = {}) => new Function('$json', '$', workflow.nodes.find((n) => n.name === name).parameters.jsCode)(
  json, (n) => ({ isExecuted: n in nodes, first: () => ({ json: nodes[n] }) }))[0].json;

const question = (n, skill) => ({ n, skill, requirement: skill, priority: 'required' });
const open = (...skills) => ({ status: 'asking', questions: skills.map((s, i) => question(i + 1, s)) });
// The type a message gets in a chat with this CV state.
const typeOf = (chatInput, cv = null) => {
  const classified = run(main, 'Classify Input', { chatInput });
  return run(main, 'Resolve Type', { cv }, { 'Demo Gate': classified }).type;
};
const POSTING = `Backend Engineer. ${'We build software for shops. '.repeat(20)}`;

test('"Tailor my CV" is recognised, and only as the whole message', () => {
  for (const m of ['Tailor my CV', 'tailor my cv.', 'Please customise my resume', 'Adapt the résumé!']) assert.equal(typeOf(m), 'tailor_cv', m);
  assert.equal(typeOf('Can you tailor my CV to a different job?'), 'follow_up');
});

test('answers are recognised while questions are open', () => {
  for (const m of ['1 no, 2 yes: used it at Cargoline', '1. yes', '2) no', 'none', 'None.', '1 maybe']) assert.equal(typeOf(m, open('Kafka', 'Go')), 'cv_answers', m);
});

test('a long answer, or one with a link, is still an answer', () => {
  assert.equal(typeOf(`1 yes: at Cargoline, see https://example.com/work ${'and more '.repeat(60)}`, open('Kafka', 'Go')), 'cv_answers');
});

test('a plain yes or no counts only with exactly one open question', () => {
  assert.equal(typeOf('yes, used it at Cargoline', open('Kafka')), 'cv_answers');
  assert.equal(typeOf('yes, used it at Cargoline', open('Kafka', 'Go')), 'follow_up');
});

test('without open questions, nothing is read as an answer', () => {
  for (const cv of [null, { status: 'done', questions: [] }]) {
    assert.equal(typeOf('1 yes', cv), 'follow_up');
    assert.equal(typeOf('none', cv), 'follow_up');
    assert.equal(typeOf(`No experience needed! ${POSTING}`, cv), 'new_posting_text');
  }
});

test('postings, links, follow-ups and approvals work as before, with or without open questions', () => {
  for (const cv of [null, open('Kafka', 'Go')]) {
    assert.equal(typeOf(POSTING, cv), 'new_posting_text');
    assert.equal(typeOf('https://example.com/job/1', cv), 'new_posting_url');
    assert.equal(typeOf('Make it shorter', cv), 'follow_up');
    assert.equal(typeOf('approve', cv), 'approve');
  }
});

test('the demo rules win over an answer', () => {
  const gate = { ...run(main, 'Classify Input', { chatInput: '1 yes' }), type: 'demo_limit' };
  assert.equal(run(main, 'Resolve Type', { cv: open('Kafka') }, { 'Demo Gate': gate }).type, 'demo_limit');
});

test('the file link accepts only a real ID and a known type', () => {
  const file = load('43_cv_file.json');
  const ask = (query) => run(file, 'Check Link', { query });
  const id = '3f2b8c1e-0a4d-4b6f-9c2e-7d1a5e8f0b3c';
  assert.deepEqual(ask({ id, type: 'pdf' }), { ok: true, id, type: 'pdf' });
  assert.equal(ask({ id }).type, 'pdf');
  for (const query of [{}, { id: 'x' }, { id: `${id}' OR 1=1` }, { id, type: 'exe' }, { id: [id, id] }]) assert.equal(ask(query).ok, false, JSON.stringify(query));
});

test('the file name comes from the CV, with safe characters only', () => {
  const file = load('43_cv_file.json');
  const name = (cvName, type) => run(file, 'File Reply', { name: cvName, pdf: 'eA==', tex: 'x' }, { 'Check Link': { type } }).file_name;
  assert.equal(name('John Doe', 'pdf'), 'John_Doe_CV.pdf');
  assert.equal(name('Zoë "X"\r\nO\'Brien', 'tex'), 'Zoe_X_O_Brien_CV.tex');
  assert.equal(name('', 'pdf'), 'CV.pdf');
});
