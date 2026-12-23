// How 44 CV Answers reads the applicant's answers, and what the letter may use from them. Runs without n8n or a model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fixture = (name) => require(`../fixtures/cv/${name}.json`);
const { match } = fixture('en_engineer_match');

const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', '44_cv_answers.json'), 'utf8'));
const run = (name, json, nodes) => new Function('$json', '$', workflow.nodes.find((n) => n.name === name).parameters.jsCode)(json, (n) => ({ first: () => ({ json: nodes[n] }) }))[0].json;

const QUESTIONS = ['Kubernetes', 'Kafka', 'Terraform'].map((skill, i) => ({ n: i + 1, skill, requirement: match.gaps[i], priority: i ? 'preferred' : 'required' }));
const input = (over = {}) => ({ match, cv: structuredClone(fixture('john_master')), questions: QUESTIONS, message: 'none', ...over });
// said: what the model read from the message, as [n, answer, description, skills].
function answers(data, said = []) {
  const nodes = { 'When Executed by Another Workflow': data };
  const read = run('Check Answers', { output: { answers: said.map(([n, answer, description = '', skills = []]) => ({ n, answer, description, skills })) } }, nodes);
  return run('For Letter', read, nodes);
}

test('answers: no answer means no, and "none" answers everything (C8)', () => {
  assert.deepEqual(answers(input({ message: '2 yes' }), [[2, 'yes']]).answers.map((a) => a.has), [false, true, false]);
  const none = answers(input({ message: 'None.' }));
  assert.equal(none.status, 'ok');
  assert.deepEqual(none.answers.map((a) => a.has), [false, false, false]);
});

test('an unclear answer is asked again', () => {
  const r = answers(input({ message: '1 maybe' }), [[1, 'unclear']]);
  assert.equal(r.status, 'unclear');
  assert.match(r.reply, /1\. Kubernetes/);
  assert.doesNotMatch(r.reply, /Kafka/);
});

test('a description must be in the message, and is cut at 300 characters (C27)', () => {
  const long = `at Cargoline ${'x'.repeat(337)}`;
  assert.equal(answers(input({ message: '2 yes: at Cargoline' }), [[2, 'yes', 'led Kafka for 50 people']]).answers[1].description, '');
  const cut = answers(input({ message: `2 yes: ${long}` }), [[2, 'yes', long]]);
  assert.equal(cut.answers[1].description, long.slice(0, 300));
  assert.match(cut.note, /300/);
});

test('an answer belongs to the job or project it names, never to a guess (C10, C11)', () => {
  const place = (d, data = {}) => answers(input({ message: `2 yes: ${d}`, ...data }), [[2, 'yes', d]]).answers[1].place;
  assert.equal(place('used it at cargoline'), 'exp1');
  assert.equal(place('for the Shipment ETA service'), 'prj1');
  assert.equal(place('used it for event streaming'), '');
  const twice = structuredClone(fixture('john_master'));
  twice.experience[1].employer = 'Cargoline B.V. (fictional)';
  assert.equal(place('used it at Cargoline', { cv: twice }), '');
  assert.equal(place('as Junior Software Engineer at Cargoline', { cv: twice }), 'exp2');
});

test('a clear "no" wins, whatever the model read (C8)', () => {
  const wrong = [[1, 'yes'], [2, 'yes'], [3, 'yes']];
  const has = (message) => answers(input({ message }), wrong).answers.map((a) => a.has);
  assert.deepEqual(has('1 no, 2 yes, 3 yes'), [false, true, true]);
  assert.deepEqual(has('1. Yes\n2. No\n(3) no.'), [true, false, false]);
  assert.deepEqual(has('1 yes: moved 3 apps, 2 no longer in use, 2 yes, 3 yes'), [true, true, true]);
});

test('"none of them" answers everything', () => {
  const r = answers(input({ message: 'None of them.' }));
  assert.deepEqual([r.status, r.answers.map((a) => a.has)], ['ok', [false, false, false]]);
});

// What the letter may use.
const ask = (n, names, over = {}) => ({ n, kind: 'skill', names, match: 'all', question: `Have you worked with ${names.join(' and ')}?`, skill: names.join(', '), requirements: [names.join(' and ')], ...over });
const forLetter = (questions, gaps, message, said, over = {}) => answers(input({ questions, message, match: { matched: [], gaps }, ...over }), said).for_letter;

test('a yes becomes a quote for the letter, and a no does not', () => {
  const d = 'used it at Cargoline to send tracking events';
  const r = forLetter([ask(1, ['Kubernetes']), ask(2, ['Kafka'])], ['Kubernetes', 'Kafka'], `1 no, 2 yes: ${d}`, [[1, 'no'], [2, 'yes', d, ['Kafka']]]);
  assert.deepEqual(r.confirmed, [{ requirement: 'Kafka', quote: `Asked "Have you worked with Kafka?", the applicant confirmed: Kafka. In their words: "${d}"` }]);
  assert.deepEqual(r.gaps, ['Kubernetes']);
});

test('a yes without a name or a description is a plain yes', () => {
  const trait = ask(1, [], { kind: 'quality', question: 'Do you learn quickly?', requirements: ['Learns quickly'] });
  assert.deepEqual(forLetter([trait], ['Learns quickly'], '1 yes', [[1, 'yes']]), { confirmed: [{ requirement: 'Learns quickly', quote: 'Asked "Do you learn quickly?", the applicant confirmed: yes.' }], gaps: [] });
});

test('a yes that names no option adds nothing', () => {
  const skill = ask(1, ['Kafka', 'RabbitMQ'], { match: 'one', need: 1, requirements: ['Kafka or RabbitMQ'] });
  const certificate = ask(1, ['CKA'], { kind: 'certificate', match: 'one', question: 'Do you have the CKA, or would you get it?', requirements: ['CKA'] });
  assert.deepEqual(forLetter([skill], ['Kafka or RabbitMQ'], '1 yes', [[1, 'yes']]), { confirmed: [], gaps: ['Kafka or RabbitMQ'] });
  assert.deepEqual(forLetter([certificate], ['CKA'], '1 yes: I would get it', [[1, 'yes', 'I would get it', ['CKA']]]), { confirmed: [], gaps: ['CKA'] });
});

test('"two of these" stays a gap with one name, but the name counts', () => {
  const two = ask(1, ['Helm', 'Istio', 'Argo CD'], { match: 'one', need: 2, requirements: ['Two of Helm, Istio, Argo CD'] });
  const r = forLetter([two], ['Two of Helm, Istio, Argo CD'], '1 yes: Helm', [[1, 'yes', 'Helm', ['Helm']]]);
  assert.match(r.confirmed[0].quote, /confirmed: Helm\./);
  assert.deepEqual(r.gaps, ['Two of Helm, Istio, Argo CD']);
});

test('of a split requirement, only the missing part stays a gap', () => {
  const both = 'Kafka and Terraform';
  const split = [ask(1, ['Kafka']), ask(2, ['Terraform'])];
  const checked = [{ requirement: both, missing: ['Kafka', 'Terraform'] }];
  assert.deepEqual(forLetter(split, [both], '1 yes, 2 no', [[1, 'yes'], [2, 'no']], { checked }).gaps, ['Terraform']);
  assert.deepEqual(forLetter(split, [both], 'none', [], { checked }).gaps, [both]);
});

test('what could not be asked, or was left out, stays a gap', () => {
  const r = forLetter([ask(1, ['Kafka'])], ['Kafka'], 'none', [], { not_askable: ["Master's degree"], not_asked: ['Loki'] });
  assert.deepEqual(r.gaps, ['Kafka', "Master's degree", 'Loki']);
});
