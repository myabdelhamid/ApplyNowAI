// The Writer works from the confirmed answers. Runs its code without n8n or a model.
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

test('the Writer gets the confirmed answers, and only the gaps that remain', () => {
  const c = writer({ answers: { confirmed: [KAFKA], gaps: ['Kubernetes'] } });
  assert.deepEqual([c.confirmed, c.gaps], [[KAFKA], ['Kubernetes']]);
});

test('without answers, the brief is as before', () => {
  assert.deepEqual([writer({}).confirmed, writer({}).gaps], [[], ['Kafka', 'Kubernetes']]);
});

test('the prompt names the answers as an allowed source', () => {
  assert.match(node('20_writer.json', 'Write Draft').messages.messageValues[0].message, /candidate\.confirmed/);
});
