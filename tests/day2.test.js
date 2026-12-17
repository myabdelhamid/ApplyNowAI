const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, runWorkflow, newSessionId } = require('./helpers/n8n');
const { startFixtureServer } = require('./helpers/fixture-server');

const posting = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', name), 'utf8');
const analyze = (name) => runWorkflow('apWorkerAnalyz10', { posting_text: posting(name) });
const mentions = (list, pattern) => list.some((item) => pattern.test(item));

test('analyzes an English posting', async () => {
  const a = await analyze('en_engineer.txt');
  assert.equal(a.posting_language, 'en');
  assert.match(a.company, /Northwind/);
  for (const skill of [/python/i, /sql/i, /rest/i, /kubernetes/i]) {
    assert.ok(mentions(a.must_have, skill), `must_have misses ${skill}: ${JSON.stringify(a.must_have)}`);
  }
  assert.ok(mentions(a.nice_to_have, /kafka/i));
  assert.ok(!mentions(a.must_have, /kafka|terraform/i), 'nice-to-haves leaked into must_have');
});

test('analyzes a German posting', async () => {
  const a = await analyze('de_engineer.txt');
  assert.equal(a.posting_language, 'de');
  for (const skill of [/python/i, /sql/i, /docker/i]) {
    assert.ok(mentions(a.must_have, skill), `must_have misses ${skill}: ${JSON.stringify(a.must_have)}`);
  }
  assert.ok(mentions(a.nice_to_have, /kubernetes/i));
  assert.ok(!mentions(a.must_have, /kubernetes|grafana/i), 'wünschenswert items leaked into must_have');
});

test('a qualifications list with no required/optional markers is all must-have', async () => {
  const a = await analyze('soft_profile.txt');
  for (const topic of [/vue|clean/i, /relational|across|end to end|end-to-end/i, /clinic staff|feedback/i, /reusable|one-off/i]) {
    assert.ok(mentions(a.must_have, topic), `must_have misses ${topic}: ${JSON.stringify(a.must_have)}`);
  }
  assert.ok(!mentions(a.must_have, /healthcare|flexible/i), 'benefits leaked into must_have');
});

test('fetched posting page is analyzed', async () => {
  const server = await startFixtureServer();
  try {
    const reply = await chat(server.url('/ok'), newSessionId());
    assert.match(reply, /Northwind/);
    assert.match(reply, /Kubernetes/);
  } finally {
    await server.close();
  }
});

test('blocked URL asks for pasted text', async () => {
  const server = await startFixtureServer();
  try {
    assert.match(await chat(server.url('/403'), newSessionId()), /couldn.t read that page/i);
  } finally {
    await server.close();
  }
});

test('JS-only page asks for pasted text', async () => {
  const server = await startFixtureServer();
  try {
    assert.match(await chat(server.url('/js-only'), newSessionId()), /couldn.t read that page/i);
  } finally {
    await server.close();
  }
});
