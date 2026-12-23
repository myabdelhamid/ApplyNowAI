// How the chat tells "Tailor my CV", "Write a cover letter" and answers apart from postings and follow-ups, and the download link's rules.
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

test('natural answers are recognised while questions are open', () => {
  const two = open('Kubernetes', 'C#');
  const long = 'and we kept it running for the whole team '.repeat(12);
  for (const m of [
    '1. Kubernetes: no\n2. C#: yes, used it at Cargoline, see https://example.com/work', `C#: yes, used it at Cargoline ${long}`, '- Kubernetes: no\n- C#: yes', 'kubernetes no, C# yes',
    '1 and 2 no', '1, 2: no', '(1) yes', '#1 yes', '1 – yes', '1 yep', '2: nope', 'none of them', 'None of these.',
  ]) assert.equal(typeOf(m, two), 'cv_answers', m);
  for (const m of ['Kubernetes is hard, make it shorter', '2 yellow flags in this letter?', 'Is C# required?']) assert.equal(typeOf(m, two), 'follow_up', m);
});

test('a posting that starts with "No" is still a posting', () => {
  assert.equal(typeOf(`No two days are the same here. ${POSTING}`, open('Kafka')), 'new_posting_text');
  assert.equal(typeOf('yes used it at Cargoline', open('Kafka')), 'cv_answers');
});

test('"Tailor my CV" also works in quotes, as the reply prints it, and with small additions', () => {
  for (const m of ['"Tailor my CV"', '“Tailor my CV”.', 'Tailor my CV please', 'tailor cv', 'Tailor my CV for this job']) assert.equal(typeOf(m), 'tailor_cv', m);
});

const load41 = { next: 'ask', reply: 'x', questions: [question(1, 'Kafka')], not_asked: [], not_askable: [], still_open: ['A degree and Kafka'], checked: [{ requirement: 'Linux', missing: [] }] };

test('the questions of 41 stay with the chat, and a very long answer is cut', () => {
  const { cv } = run(main, 'Questions Result', load41);
  assert.deepEqual([cv.status, cv.still_open, cv.answers], ['asking', ['A degree and Kafka'], []]);
  const sent = run(main, 'CV Answers Input', { brief: { match: {} }, cv_master: {} }, { 'Resolve Type': { cv, chatInput: 'x'.repeat(20000) } });
  assert.deepEqual([sent.checked, sent.still_open, sent.message.length], [load41.checked, ['A degree and Kafka'], 12000]);
});

test('"Write a cover letter" is recognised, and only as the whole message', () => {
  for (const m of ['Write a cover letter', 'write my cover letter.', 'Please create a cover letter', '"Write a cover letter"', 'Cover letter please', 'Write me a cover letter for this job']) {
    assert.equal(typeOf(m), 'write_letter', m);
    assert.equal(typeOf(m, open('Kafka')), 'write_letter', m);
  }
  for (const m of ['Can you write me a cover letter in German?', 'Is the cover letter final?']) assert.equal(typeOf(m), 'follow_up', m);
});

test('the CV and the letter wait for the answers', () => {
  const step = (type, cv, cv_master = {}) => run(main, 'Next Step', { cv_master }, { 'Resolve Type': { type, cv } }).step;
  const answered = { status: 'answered' };
  const old = { status: 'done', questions: [] };
  for (const type of ['tailor_cv', 'write_letter']) {
    assert.equal(step(type, open('Kafka')), 'still_open');
    assert.equal(step(type, null), 'ask');
  }
  for (const cv of [answered, old]) assert.deepEqual([step('tailor_cv', cv), step('write_letter', cv)], ['tailor', 'letter']);
  assert.equal(step('cv_answers', open('Kafka')), 'answers');
  for (const cv of [null, answered, open('Kafka')]) assert.equal(step('follow_up', cv), 'follow_up');
  assert.deepEqual(['tailor_cv', 'cv_answers', 'write_letter', 'follow_up'].map((t) => step(t, null, null)), ['not_loaded', 'not_loaded', 'letter', 'follow_up']);
});

test('answers are saved for the CV and for the letter', () => {
  const cv = open('Kafka');
  const nodes = { 'Load Session': { brief: { match: { gaps: ['Kafka'] } } }, 'Resolve Type': { cv } };
  const for_letter = { confirmed: [{ requirement: 'Kafka', quote: 'q' }], gaps: [] };
  const ok = run(main, 'Answers Result', { status: 'ok', answers: [{ n: 1, has: true }], note: 'Cut at 300.', for_letter }, nodes);
  assert.deepEqual([ok.cv.status, ok.cv.questions, ok.cv.answers], ['answered', cv.questions, [{ n: 1, has: true }]]);
  // The match stays as it was: 42 needs it for the coverage.
  assert.deepEqual(ok.brief, { match: { gaps: ['Kafka'] }, answers: for_letter });
  assert.match(ok.output, /^Cut at 300\.\n\nThanks, I saved your answers\. Reply "Tailor my CV"[^]*"Write a cover letter"/);
  for (const failed of [{ status: 'unclear', reply: 'again?' }, { error: 'x' }]) {
    const r = run(main, 'Answers Result', failed, nodes);
    assert.deepEqual([r.cv, r.brief], [cv, nodes['Load Session'].brief]);
    assert.ok(r.output);
  }
});

test('a chat from before the saved answers can still make its CV', () => {
  const sent = run(main, 'CV Tailor Input', { brief: {}, cv_master: {} }, { 'Resolve Type': { cv: { status: 'done', questions: [] } }, 'Chat Trigger': { sessionId: 's' } });
  assert.deepEqual([sent.questions, sent.answers, sent.note], [[], [], '']);
});

test('open questions are shown again, with the way to skip them', () => {
  const value = main.nodes.find((n) => n.name === 'Questions Still Open').parameters.assignments.assignments[0].value.replace(/^=\{\{|\}\}$/g, '');
  const reply = new Function('$', `return (${value});`)(() => ({ first: () => ({ json: { cv: open('Kafka', 'Go') } }) }));
  assert.match(reply, /`none`[^]*1\. Have you worked with Kafka\?\n2\. Have you worked with Go\?/);
});

test('the agent works without a letter, and knows the confirmed answers', () => {
  const brief = { posting: {}, match: { matched: [], gaps: ['Kafka', 'Go'] }, answers: { confirmed: [{ requirement: 'Kafka', quote: 'q' }], gaps: ['Go'] } };
  const context = JSON.parse(run(main, 'Follow-up Context', { brief, draft: null, review: null }).context);
  assert.deepEqual([context.cover_letter, context.review, context.gaps, context.confirmed_answers.length], [null, null, ['Go'], 1]);
});

test('a long row of digits does not hold up the chat', () => {
  const start = Date.now();
  typeOf(`${'1'.repeat(40)} x`, open('Kafka', 'Go'));
  assert.ok(Date.now() - start < 1000);
});

test('answers to whole questions are recognised, also with the question copied', () => {
  const cv = { status: 'asking', questions: [
    { n: 1, question: 'Are you curious and do you learn quickly?', skill: 'You are curious and you learn quickly', names: [] },
    { n: 2, question: 'Have you worked with Kafka, RabbitMQ or a similar message broker? Which one?', skill: 'Kafka, RabbitMQ', names: ['Kafka', 'RabbitMQ'] }] };
  for (const m of ['1 yes, 2 yes: RabbitMQ', '1. Are you curious and do you learn quickly? Yes\n2. no', 'RabbitMQ: yes', '2. Have you worked with Kafka, RabbitMQ or a similar message broker? Which one? yes: Kafka']) assert.equal(typeOf(m, cv), 'cv_answers', m);
  for (const m of ['Are you sure about the salary?', 'What does question 2 mean?']) assert.equal(typeOf(m, cv), 'follow_up', m);
});
