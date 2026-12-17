const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkflow } = require('./helpers/n8n');

const research = (company, roleTitle, postingText = '') =>
  runWorkflow('apWorkerResear11', { company, role_title: roleTitle, posting_text: postingText });

test('researches a real company', async () => {
  const result = await research('Booking.com', 'Backend Engineer');
  assert.equal(result.research_available, true, JSON.stringify(result));
  assert.ok(result.sources.length > 0, 'research must cite sources');
  for (const source of result.sources) assert.match(source, /^https?:\/\//);
  for (const news of result.recent_news) assert.match(news.url, /^https?:\/\//);
});

test('no reliable results for an invented company', async () => {
  const result = await research('Zorblax Quantum Pickles BV', 'Backend Engineer');
  assert.equal(result.research_available, false, JSON.stringify(result));
  assert.equal(result.products.length, 0, 'must not invent products');
  assert.equal(result.recent_news.length, 0, 'must not invent news');
});

// Guardrail row 4: the researcher only reads, only public addresses, at most 6 steps.
const { startFixtureServer } = require('./helpers/fixture-server');
const researcher = require('../workflows/11_worker_company_researcher.json');
const fetchPage = (url) => runWorkflow('apToolFetchPg013', { url });

test('researcher has only read-only tools and a 6-step cap', () => {
  const toolNames = Object.entries(researcher.connections)
    .filter(([, outputs]) => outputs.ai_tool)
    .map(([name]) => name)
    .sort();
  assert.deepEqual(toolNames, ['fetch_page', 'web_search']);
  const search = researcher.nodes.find((n) => n.name === 'web_search');
  assert.equal(search.parameters.url, 'https://api.tavily.com/search', 'search must only call Tavily');
  const agent = researcher.nodes.find((n) => n.type.endsWith('.agent'));
  assert.ok(agent.parameters.options.maxIterations <= 6);
});

test('fetch tool refuses internal addresses', async () => {
  for (const url of ['http://postgres:5432', 'http://localhost:5678', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1', 'http://[::1]/', 'http://0x7f.0.0.1/']) {
    const result = await fetchPage(url);
    assert.match(result.error ?? '', /Address refused/, `${url} was not refused: ${JSON.stringify(result)}`);
  }
});

test('fetch tool reads a public page as text', async () => {
  const server = await startFixtureServer();
  try {
    const result = await fetchPage(server.url('/ok'));
    assert.equal(result.error, undefined, JSON.stringify(result));
    assert.match(result.text, /Jobs/);
    assert.doesNotMatch(result.text, /<script|var x/);
  } finally {
    await server.close();
  }
});
