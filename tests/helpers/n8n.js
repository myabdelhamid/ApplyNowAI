const { execFile } = require('node:child_process');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');

const run = promisify(execFile);

// POSTs JSON to n8n. Uses node:http because fetch gives up after 5 minutes,
// and a run with two revisions can take about 8. agent: false opens a fresh
// connection each time, so no reused socket points at an n8n container that has restarted.
function post(path, body, timeoutMs = 0) {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://localhost:5678${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, agent: false, timeout: timeoutMs }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.end(JSON.stringify(body));
  });
}

async function chat(message, sessionId) {
  const res = await post('/webhook/applypilot-chat/chat', { action: 'sendMessage', sessionId, chatInput: message });
  if (res.status !== 200) throw new Error(`chat returned ${res.status}: ${res.text}`);
  return JSON.parse(res.text).output;
}

// A posting, the answers to its questions, then the first letter. Returns the reply with the letter.
// When the posting leaves nothing to ask, "none" is an ordinary message and changes nothing.
async function letterRun(posting, sessionId, answers = 'none') {
  await chat(posting, sessionId);
  await chat(answers, sessionId);
  return chat('Write a cover letter', sessionId);
}

// Runs a sub-workflow through the test-only harness workflow.
async function runWorkflow(workflowId, input) {
  const res = await post('/webhook/test-harness', { workflowId, input });
  if (res.status !== 200) throw new Error(`harness returned ${res.status}: ${res.text}`);
  return JSON.parse(res.text);
}

async function sql(select) {
  const { stdout } = await run('docker', [
    'compose', 'exec', '-T', 'postgres', 'sh', '-c',
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A -c "$1"', 'sh',
    `select coalesce(json_agg(t), '[]') from (${select}) t`,
  ]);
  return JSON.parse(stdout);
}

// For statements that change data (DELETE, UPDATE).
async function sqlRun(statement) {
  await run('docker', [
    'compose', 'exec', '-T', 'postgres', 'sh', '-c',
    'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q -c "$1"', 'sh', statement,
  ]);
}

const newSessionId = () => `test-${randomUUID()}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Recreates the n8n container with these env vars and waits until webhooks answer.
// A var set to undefined is left out, so Compose takes its value from .env.
async function restartN8n(vars) {
  const env = { ...process.env, ...vars };
  for (const key of Object.keys(vars)) if (vars[key] === undefined) delete env[key];
  await run('docker', ['compose', 'up', '-d', 'n8n'], { env });
  for (let i = 0; i < 60; i++) {
    try {
      // node:http, not fetch: fetch could hang forever here while n8n was starting.
      const res = await post('/webhook/test-harness', {}, 5000);
      if (res.status !== 404) return;
    } catch {
      // Not up yet.
    }
    await sleep(2000);
  }
  throw new Error('n8n did not come back after restart');
}

// Runs fn with n8n restarted under extra env vars, then restores the .env values.
async function withEnv(vars, fn) {
  await restartN8n(vars);
  try {
    return await fn();
  } finally {
    await restartN8n(Object.fromEntries(Object.keys(vars).map((key) => [key, undefined])));
  }
}

module.exports = { letterRun, chat, runWorkflow, sql, sqlRun, newSessionId, withEnv };
