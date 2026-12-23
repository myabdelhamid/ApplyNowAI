// The Writer and the Reviewer work from the same confirmed answers. Runs their code without n8n or a model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const node = (file, name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', file), 'utf8')).nodes.find((n) => n.name === name).parameters;
const KAFKA = { requirement: 'Kafka', quote: 'Asked "Have you worked with Kafka?", the applicant confirmed: Kafka.' };
const brief = (over) => ({ posting: {}, company: {}, user_prefs: {}, match: { matched: [{ requirement: 'Python', priority: 'required', quotes: ['Python (5 years)'] }], gaps: ['Kafka', 'Kubernetes'] }, ...over });

const writer = (over) => {
  const { prompt } = new Function('$', '$input', node('20_writer.json', 'Build Writer Input').jsCode)(() => ({ first: () => ({ json: { brief: brief(over) } }) }), { all: () => [] })[0].json;
  return JSON.parse(prompt.slice(prompt.indexOf('{'), prompt.indexOf('\n\nPast letters'))).candidate;
};
const reviewer = (over) => {
  const text = node('21_reviewer.json', 'Check Claims').text;
  const expression = text.slice(text.indexOf('{{', text.indexOf('Brief:')) + 2, text.lastIndexOf('}}'));
  return JSON.parse(new Function('$json', `return (${expression});`)({ brief: brief(over) })).candidate;
};

test('the Writer gets the confirmed answers, and only the gaps that remain', () => {
  const c = writer({ answers: { confirmed: [KAFKA], gaps: ['Kubernetes'] } });
  assert.deepEqual([c.confirmed, c.gaps], [[KAFKA], ['Kubernetes']]);
});

test('without answers, the brief is as before', () => {
  assert.deepEqual([writer({}).confirmed, writer({}).gaps], [[], ['Kafka', 'Kubernetes']]);
  assert.deepEqual(reviewer({}).confirmed, []);
});

test('the Reviewer checks against the same answers', () => {
  assert.deepEqual(reviewer({ answers: { confirmed: [KAFKA], gaps: [] } }).confirmed, [KAFKA]);
});

test('both prompts name the answers as an allowed source', () => {
  for (const [file, name] of [['20_writer.json', 'Write Draft'], ['21_reviewer.json', 'Check Claims']]) assert.match(node(file, name).messages.messageValues[0].message, /candidate\.confirmed/, file);
});
