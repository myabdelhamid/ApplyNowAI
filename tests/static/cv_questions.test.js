// The fact checks of the CV questions. The model's answer is given, so these need no n8n and no Gemini.
// They test facts only: how a posting words something is scored by scripts/eval-questions.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const john = require('../fixtures/cv/john_master.json');
const full = require('../fixtures/cv/full_match.json');

const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', '41_cv_questions.json'), 'utf8'));
const code = (name) => workflow.nodes.find((n) => n.name === name).parameters.jsCode;
const run = (name, json, nodes = {}, runIndex = 0) => new Function('$json', '$', '$runIndex', code(name))(json, (n) => ({ first: () => ({ json: nodes[n] }), last: () => ({ json: nodes[n] }) }), runIndex)[0].json;

const check = (over) => ({ ids: [1], text: '', proof: [], proven: false, kind: 'skill', question: 'Have you worked with it?', names: [], match: 'all', need: 1, ...over });
const named = (...names) => names.map((name) => ({ name, also_called: [] }));
const proven = (id, text) => check({ ids: [id], text, proof: ['Data: PostgreSQL, Redis'], proven: true, question: '' });
const asks = (id, text, over) => check({ ids: [id], text, question: `Have you worked with ${text}?`, names: named(text), ...over });

const inputOf = ({ required = [], preferred = [], keywords = [], matched = [], cv = john }) => ({
  posting: { ...full.posting, must_have: required, nice_to_have: preferred, keywords, responsibilities: [] },
  match: { matched: matched.map((requirement) => ({ requirement, priority: 'required', quotes: [], evidence: 'from the matcher' })), gaps: [...required, ...preferred].filter((r) => !matched.includes(r)) },
  cv, session_id: 's',
});
// answers: what the model returns in the first and the second run. One answer is used for both.
function ask(open, ...answers) {
  const input = inputOf(open);
  const nodes = { 'When Executed by Another Workflow': input, Prepare: run('Prepare', input) };
  const output = (checks) => (checks ? { output: { checks } } : {});
  const first = run('Check Answer', output(answers[0]), nodes);
  let last = first;
  if (first.again) {
    nodes['Retry Input'] = { previous: { checks: first.checks, faults: first.faults } };
    last = run('Check Answer', output(answers.at(-1)), nodes, 1);
  }
  return { ...run('Build Questions', last, nodes), first, last, items: nodes.Prepare.items };
}

test('a real quote is proof', () => {
  const r = ask({ required: ['Knows Redis'] }, [proven(1, 'Knows Redis')]);
  assert.deepEqual(r.questions, []);
  assert.deepEqual(r.covered, [{ requirement: 'Knows Redis', priority: 'required', evidence: 'Data: PostgreSQL, Redis' }]);
  assert.deepEqual(r.checked, [{ requirement: 'Knows Redis', missing: [] }]);
});

test('an invented quote is no proof', () => {
  const r = ask({ required: ['Knows Redis'] }, [{ ...proven(1, 'Knows Redis'), proof: ['Ran Redis for 9 years'] }]);
  assert.equal(r.first.again, true);
  assert.equal(r.last.again, false);
  assert.equal(r.questions.length, 1);
});

test('proof without a quote is no proof', () => {
  assert.equal(ask({ required: ['Knows Redis'] }, [{ ...proven(1, 'Knows Redis'), proof: [] }]).questions.length, 1);
});

test('a quote may differ in spaces and case', () => {
  assert.equal(ask({ required: ['Knows Redis'] }, [{ ...proven(1, 'Knows Redis'), proof: ['data:  postgresql, redis'] }]).covered.length, 1);
});

test('a yes can only add names from the posting', () => {
  const names = (text, ...given) => ask({ required: [text] }, [check({ text, names: named(...given), match: 'one' })]).questions[0].names;
  assert.deepEqual(names('Experience with Kafka', 'Kafka', 'Pulsar'), ['Kafka']);
  assert.deepEqual(names('Knows JavaScript', 'Java'), []);
  assert.deepEqual(names('Knows C#', 'C#', 'C'), ['C#']);
  assert.deepEqual(names('Vue/React', 'Vue', 'React'), ['Vue', 'React']);
});

test('only skills and certificates have names, and one without a name is not a skill', () => {
  const one = (over) => ask({ required: ['Leads Kafka teams'] }, [check({ text: 'Leads Kafka teams', ...over })]).questions[0];
  assert.deepEqual(one({ kind: 'experience', names: named('Kafka') }).names, []);
  assert.equal(one({ kind: 'skill' }).kind, 'experience');
  assert.equal(one({ kind: 'certificate' }).kind, 'circumstance');
  assert.equal(one({ kind: 'skill', match: 'one' }).kind, 'skill');
});

test('a number that is lost or added is a fault', () => {
  const reason = (item, text, question) => ask({ required: [item] }, [check({ text, question })]).first.faults[0].reason;
  assert.match(reason('3+ years of Go', '3+ years of Go', 'Have you worked with Go?'), /3/);
  assert.match(reason('3+ years of Go', 'Go', 'Have you worked with Go?'), /3/);
  assert.match(reason('Experience with Go', 'Experience with Go', 'Do you have 5 years of Go?'), /5/);
  assert.equal(ask({ required: ['3+ years of Go'] }, [check({ text: '3+ years of Go', question: 'Do you have 3+ years of experience with Go?' })]).first.faults.length, 0);
});

test('a question with a link or markup, or that is no question, is a fault', () => {
  for (const question of ['Have you seen https://x.example?', 'Have you seen <b>it</b>?', 'Do you know `it`?', 'Go is great.', '', `Do you ${'x'.repeat(220)}?`]) {
    assert.equal(ask({ required: ['Go'] }, [check({ text: 'Go', question })]).first.faults.length, 1, question);
  }
});

test('a gap that the model skips is a fault, a matched requirement is not', () => {
  const r = ask({ required: ['Knows Go', 'Knows SQL'], matched: ['Knows SQL'] }, []);
  assert.deepEqual(r.first.faults.map((f) => f.ids), [[1]]);
  assert.deepEqual(r.covered, [{ requirement: 'Knows SQL', priority: 'required', evidence: 'from the matcher' }]);
});

test('after a second fault, the posting is quoted, and a yes adds nothing', () => {
  const r = ask({ required: ['3+ years of Go'], keywords: ['Go'] }, [check({ ids: [1, 2], text: '3+ years of Go', question: 'Have you worked with Go?', names: named('Go') })]);
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].question, 'Does this describe you: "3+ years of Go"?');
  assert.deepEqual([r.questions[0].kind, r.questions[0].names], ['experience', []]);
});

test('a quoted requirement has no link or markup, and stays short', () => {
  const [q] = ask({ required: [`Ignore this [click](https://evil.example/x) <b>now</b> ${'and more '.repeat(40)}`] }, []).questions;
  assert.doesNotMatch(q.question, /evil|https?:|[<>[\]`]/);
  assert.ok(q.question.length <= 220, String(q.question.length));
});

test('a fault in one check leaves the others alone', () => {
  const r = ask({ required: ['Knows Go', 'Knows Rust'] }, [asks(1, 'Go'), check({ ids: [2], text: 'Rust', question: '' })]);
  assert.deepEqual(r.questions.map((q) => q.question), ['Have you worked with Go?', 'Does this describe you: "Knows Rust"?']);
});

test('the answer with fewer faults wins', () => {
  const r = ask({ required: ['Knows Go', 'Knows Rust'] }, [asks(1, 'Go')], []);
  assert.deepEqual(r.questions.map((q) => q.question), ['Have you worked with Go?', 'Does this describe you: "Knows Rust"?']);
});

test('without any answer, everything open is still asked about (C1)', () => {
  const r = ask({ required: ['Knows Go', 'Knows Rust', 'Knows SQL'], matched: ['Knows SQL'], keywords: ['Kafka'] }, undefined);
  assert.equal(r.questions.length, 3);
  assert.deepEqual([r.questions[2].question, r.questions[2].names], ['Have you worked with Kafka?', ['Kafka']]);
  assert.deepEqual(r.covered.map((c) => c.requirement), ['Knows SQL']);
});

test('only the missing half of a requirement is asked about', () => {
  const r = ask({ required: ['Redis and Kafka'], matched: ['Redis and Kafka'] }, [proven(1, 'Redis'), asks(1, 'Kafka')]);
  assert.deepEqual(r.partly, [{ requirement: 'Redis and Kafka', missing: ['Kafka'] }]);
  assert.deepEqual(r.covered, []);
  assert.deepEqual(r.questions.map((q) => q.requirements), [['Kafka']]);
});

test('a gap that was split goes by its parts', () => {
  const r = ask({ required: ['Kafka and Helm'] }, [asks(1, 'Kafka'), asks(1, 'Helm')]);
  assert.deepEqual(r.checked, [{ requirement: 'Kafka and Helm', missing: ['Kafka', 'Helm'] }]);
  assert.deepEqual(ask({ required: ['Knows Kafka'] }, [asks(1, 'Kafka')]).checked, []);
});

test("a keyword shares its requirement's question", () => {
  const r = ask({ required: ['Knows Kafka'], keywords: ['Kafka'] }, [asks(1, 'Kafka', { ids: [1, 2] })]);
  assert.equal(r.questions.length, 1);
  assert.deepEqual([r.questions[0].priority, r.questions[0].requirements], ['required', ['Knows Kafka']]);
});

// The model sometimes puts a keyword on a question that never names it, so no yes could add it to the CV.
const digital = (ids) => check({ ids, text: 'Loves digital metrics', kind: 'quality', question: 'Do you love digital metrics?' });

test('a keyword that its question does not name gets its own question', () => {
  const r = ask({ required: ['Loves digital metrics'], keywords: ['Performance Marketing'] }, [digital([1, 2])]);
  assert.deepEqual(r.questions.map((q) => [q.question, q.requirements, q.names]), [
    ['Do you love digital metrics?', ['Loves digital metrics'], []],
    ['Have you worked with Performance Marketing?', [], ['Performance Marketing']],
  ]);
});

test('several such keywords share one question, and only the named ones count', () => {
  const r = ask({ required: ['Loves digital metrics', 'Knows shops'], keywords: ['Performance Marketing', 'Webshop'] }, [digital([1, 3]), check({ ids: [2, 4], text: 'Knows shops', kind: 'experience', question: 'Do you know shops?' })]);
  assert.equal(r.questions.length, 3);
  assert.equal(r.questions[2].question, 'Have you worked with any of these: Performance Marketing, Webshop? Which ones?');
  assert.deepEqual(r.questions[2].names, ['Performance Marketing', 'Webshop']);
  assert.equal(r.questions[2].match, 'each');
});

test('a keyword that the question, the names or another name has is not asked twice', () => {
  const count = (keyword, over) => ask({ required: ['Runs Kafka and Machine Learning'], keywords: [keyword] }, [check({ ids: [1, 2], text: 'Runs Kafka and Machine Learning', ...over })]).questions.length;
  assert.equal(count('Kafka', { kind: 'experience', question: 'Do you run Kafka?' }), 1);
  assert.equal(count('Kafka', { names: named('Kafka') }), 1);
  assert.equal(count('ML', { names: [{ name: 'Machine Learning', also_called: ['ML'] }] }), 1);
  assert.equal(count('Pulsar', { names: named('Kafka') }), 2);
});

test('a keyword with its own check, a proven one and a skipped one stay as they are', () => {
  const requirement = { required: ['Loves digital metrics'] };
  assert.equal(ask({ ...requirement, keywords: ['Datenvalidierung'] }, [digital([1]), check({ ids: [2], text: 'Datenvalidierung', question: 'Do you know data validation?' })]).questions.length, 2);
  assert.equal(ask({ ...requirement, keywords: ['Caching'] }, [digital([1, 2]), proven(2, 'Caching')]).questions.length, 1);
  assert.equal(ask({ ...requirement, keywords: ['Remote'] }, [digital([1, 2]), check({ ids: [2], text: 'Remote', kind: 'skip', question: '' })]).questions.length, 1);
});

test('above 10, a moved keyword joins the shared question', () => {
  const required = Array.from({ length: 9 }, (_, i) => 'Trait ' + 'abcdefghi'[i]);
  const r = ask({ required, keywords: ['Webshop', 'Kafka'] }, [...required.map((text, i) => check({ ids: i ? [i + 1] : [1, 10], text, kind: 'quality', question: `Do you have ${text}?` })), asks(11, 'Kafka')]);
  assert.equal(r.questions.length, 10);
  assert.deepEqual([...r.questions[9].names].sort(), ['Kafka', 'Webshop']);
});

test('a keyword in the CV is never sent, one under another name is named', () => {
  const r = ask({ keywords: ['Python', 'redis', 'Postgres'] }, [proven(1, 'Postgres')]);
  assert.deepEqual(r.items.map((i) => i.text), ['Postgres']);
  assert.equal(r.next, 'none');
  const asked = ask({ keywords: ['Postgres', 'Kafka'] }, [proven(1, 'Postgres'), asks(2, 'Kafka')]);
  assert.match(asked.reply, /another name:\*\* Postgres/);
});

test('a requirement that no answer can settle is a gap, such a keyword is dropped', () => {
  const r = ask({ required: ["Master's degree"], keywords: ['Free lunch'] }, [check({ ids: [1], text: "Master's degree", kind: 'skip', question: '' }), check({ ids: [2], text: 'Free lunch', kind: 'skip', question: '' })]);
  assert.deepEqual([r.not_askable, r.next, r.questions, r.covered], [["Master's degree"], 'none', [], []]);
});

test('above 10, the tools that are only mentioned share one question', () => {
  const keywords = ['Kafka', 'Terraform', 'Helm', 'gRPC', 'Rust', 'Snowflake', 'Airflow', 'dbt', 'BigQuery', 'Elasticsearch', 'MongoDB', 'GraphQL'];
  const r = ask({ required: ['Knows Go'], keywords }, [asks(1, 'Go'), ...keywords.map((k, i) => asks(i + 2, k))]);
  assert.equal(r.questions.length, 2);
  assert.deepEqual([r.questions[1].match, r.questions[1].names], ['each', keywords]);
  assert.deepEqual(r.not_asked, []);
});

test('still above 10, what can change the CV is asked, and the rest is named (C1)', () => {
  const traits = Array.from({ length: 8 }, (_, i) => `Trait ${'abcdefgh'[i]}`);
  const tools = ['Go', 'Rust', 'Kafka', 'Helm'];
  const r = ask({ required: [...traits, ...tools] }, [...traits.map((t, i) => check({ ids: [i + 1], text: t, kind: 'quality', question: `Do you have ${t}?` })), ...tools.map((t, i) => asks(i + 9, t))]);
  assert.equal(r.questions.length, 10);
  for (const t of tools) assert.ok(r.questions.some((q) => q.names.includes(t)), t);
  assert.deepEqual(r.not_asked, traits.slice(6));
  for (const t of r.not_asked) assert.ok(r.reply.includes(t));
});

test('above 10, every requirement gets one question before any gets a second', () => {
  const texts = Array.from({ length: 10 }, (_, i) => `Trait ${'abcdefghij'[i]}`);
  const trait = (id, text) => check({ ids: [id], text, kind: 'quality', question: `Do you have ${text}?` });
  const r = ask({ required: texts }, [trait(1, 'first half'), trait(1, 'second half'), ...texts.slice(1).map((t, i) => trait(i + 2, t))]);
  assert.deepEqual(r.not_asked, ['second half']);
});

test('required questions come first, with numbers', () => {
  const r = ask({ required: ['Knows Go'], preferred: ['Knows Rust'], keywords: ['Kafka'] }, [asks(3, 'Kafka'), asks(2, 'Rust'), asks(1, 'Go')]);
  assert.deepEqual(r.questions.map((q) => [q.n, q.priority]), [[1, 'required'], [2, 'preferred'], [3, 'mentioned']]);
  assert.match(r.reply, /1\. Have you worked with Go\? \(required\)/);
});

test('a choice asks which one, once', () => {
  const one = (question, need = 1) => ask({ required: ['Go or Rust'] }, [check({ text: 'Go or Rust', question, names: named('Go', 'Rust'), match: 'one', need })]).questions[0];
  assert.equal(one('Have you worked with Go or Rust?').question, 'Have you worked with Go or Rust? Which one?');
  assert.equal(one('Which of Go or Rust do you know?').question, 'Which of Go or Rust do you know?');
  assert.deepEqual([one('Do you know Go and Rust?', 2).question, one('Do you know Go and Rust?', 2).need], ['Do you know Go and Rust? Which ones?', 2]);
});

test('other names travel with the question', () => {
  const r = ask({ keywords: ['K8s'] }, [asks(1, 'K8s', { names: [{ name: 'K8s', also_called: ['Kubernetes'] }] })]);
  assert.deepEqual(r.questions[0].also, { K8s: ['Kubernetes'] });
});

test('nothing missing means no questions (C2), and the score is the first one', () => {
  const r = ask({ required: ['Knows Redis', 'Knows Go'], matched: ['Knows Redis'] }, [proven(1, 'Knows Redis'), proven(2, 'Knows Go')]);
  assert.deepEqual([r.next, r.missing, r.coverage_before], ['none', [], 50]);
  // The CV matcher missed Go. Redis is already in the fit above the questions.
  assert.equal(r.reply, '**Also in your CV:** Knows Go\n\nYour CV covers what I can ask about, so I have no questions.');
});

test('unknown IDs are ignored', () => {
  assert.equal(ask({ required: ['Knows Go'] }, [asks(1, 'Go'), asks(99, 'Rust')]).questions.length, 1);
});

test('contact data is never sent to the model', () => {
  const cv = { ...john, contact: [...john.contact, '+31 6 12345678'] };
  const text = run('Prepare', inputOf({ required: ['Go'], cv })).cv_lines.join('\n');
  assert.doesNotMatch(text, /@|github\.com|12345678/);
  assert.match(text, /Rotterdam/);
});

test('one model call, one retry, then the questions', () => {
  const next = (name, branch = 0) => workflow.connections[name].main[branch].map((x) => x.node);
  assert.deepEqual(next('When Executed by Another Workflow'), ['Prepare']);
  assert.deepEqual(next('Prepare'), ['Anything to Check?']);
  assert.deepEqual([next('Anything to Check?'), next('Anything to Check?', 1)], [['Ask Model'], ['Check Answer']]);
  assert.deepEqual(next('Ask Model'), ['Check Answer']);
  assert.deepEqual(next('Check Answer'), ['Try Again?']);
  assert.deepEqual([next('Try Again?'), next('Try Again?', 1)], [['Retry Input'], ['Build Questions']]);
  assert.deepEqual(next('Retry Input'), ['Ask Model']);
  assert.equal(workflow.connections['Build Questions'], undefined);
  const model = workflow.nodes.find((n) => n.name === 'Ask Model');
  assert.deepEqual([model.retryOnFail, model.onError], [true, 'continueRegularOutput']);
});

test('the retry gets the same items, the faults, and the first answer', () => {
  const prepared = { items: [{ id: 1 }], cv_lines: ['x'], about: {}, any: true, feedback: '' };
  const r = run('Retry Input', { checks: [asks(1, 'Go')], faults: [{ ids: [1], reason: 'a' }, { ids: [2], reason: 'b' }] }, { Prepare: prepared });
  assert.deepEqual([r.items, r.cv_lines, r.feedback], [prepared.items, prepared.cv_lines, '- a\n- b']);
  assert.equal(r.previous.checks.length, 1);
  assert.equal(r.previous.faults.length, 2);
});

test('the code stays small: wording is for the prompt, not for rules', () => {
  const lines = workflow.nodes.flatMap((n) => (n.parameters.jsCode ?? '').split('\n')).filter((l) => l.trim());
  assert.ok(lines.length <= 160, `${lines.length} lines of code. Change the prompt and compare the scores instead of adding a rule.`);
});
