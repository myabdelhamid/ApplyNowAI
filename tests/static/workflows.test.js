// Offline checks of the workflow files. No n8n or Gemini needed, so CI runs these on every push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const files = [
  ...fs.readdirSync(path.join(root, 'workflows')).map((f) => `workflows/${f}`),
  ...fs.readdirSync(path.join(root, 'tests', 'workflows')).map((f) => `tests/workflows/${f}`),
].filter((f) => f.endsWith('.json'));

const raw = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
const parsed = {};

// The credentials users create by name in n8n (README step 3 and 4).
const CREDENTIALS = {
  'ApplyPilot Postgres': 'postgres',
  'ApplyPilot Vertex': 'googleApi',
  'ApplyPilot Tavily': 'httpHeaderAuth',
  'ApplyPilot Google Sheets': 'googleSheetsOAuth2Api',
};

test('every workflow file is valid JSON with the expected shape', () => {
  assert.ok(files.length >= 12, `only ${files.length} workflow files`);
  for (const f of files) {
    const w = JSON.parse(raw[f]);
    for (const key of ['id', 'name', 'nodes', 'connections']) assert.ok(key in w, `${f}: missing ${key}`);
    parsed[f] = w;
  }
});

test('workflow IDs are unique and readable by the import script', () => {
  const ids = new Set();
  for (const f of files) {
    // scripts/import-workflows.sh finds IDs with sed: exactly one top-level line '  "id": "...",'.
    const lines = raw[f].match(/^ {2}"id": "(.*)",$/gm) ?? [];
    assert.equal(lines.length, 1, `${f}: import script finds ${lines.length} IDs`);
    const id = parsed[f].id;
    assert.ok(!ids.has(id), `duplicate workflow ID ${id}`);
    ids.add(id);
  }
});

test('connections point at nodes that exist', () => {
  for (const f of files) {
    const names = new Set(parsed[f].nodes.map((n) => n.name));
    assert.equal(names.size, parsed[f].nodes.length, `${f}: two nodes share a name`);
    for (const [from, outputs] of Object.entries(parsed[f].connections)) {
      assert.ok(names.has(from), `${f}: connection from missing node "${from}"`);
      for (const branches of Object.values(outputs)) {
        for (const branch of branches ?? []) {
          for (const link of branch ?? []) assert.ok(names.has(link.node), `${f}: connection to missing node "${link.node}"`);
        }
      }
    }
  }
});

test('sub-workflow calls point at workflows in the repo', () => {
  const ids = new Set(Object.values(parsed).map((w) => w.id));
  for (const f of files) {
    for (const n of parsed[f].nodes) {
      const target = n.parameters?.workflowId?.value;
      if (typeof target !== 'string' || target.startsWith('=')) continue; // expressions are chosen at run time
      assert.ok(ids.has(target), `${f}: node "${n.name}" calls unknown workflow ${target}`);
    }
  }
});

test('credentials are referenced by their documented name and type, never by ID', () => {
  for (const f of files) {
    for (const n of parsed[f].nodes) {
      for (const [type, ref] of Object.entries(n.credentials ?? {})) {
        assert.equal(CREDENTIALS[ref.name], type, `${f}: node "${n.name}" uses unknown credential "${ref.name}" (${type})`);
        assert.equal(ref.id, undefined, `${f}: node "${n.name}" has a credential ID, which only exists in one n8n`);
      }
    }
  }
});

test('no secrets in workflow files', () => {
  const patterns = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /tvly-[A-Za-z0-9-]{10,}/, /AIza[0-9A-Za-z_-]{30,}/, /ya29\.[0-9A-Za-z_-]{20,}/, /"pinData":\s*\{\s*"/];
  for (const f of files) for (const p of patterns) assert.doesNotMatch(raw[f], p, `${f} matches ${p}`);
});

test('user-facing text says ApplyNow AI', () => {
  // Internal names keep the old prefix: credentials, APPLYPILOT_ settings and the webhook names.
  const internal = /APPLYPILOT_|applypilot-chat|applypilot-cv/g;
  for (const f of files) {
    for (const n of parsed[f].nodes) {
      const text = JSON.stringify(n.parameters ?? {}).replace(internal, '');
      assert.doesNotMatch(text, /ApplyPilot/i, `${f}: node "${n.name}" still says ApplyPilot`);
    }
  }
});

test('the profile is read whole, without vector search', () => {
  for (const f of files) assert.doesNotMatch(raw[f], /vectorStore|embeddings|applypilot_profile/i, f);
});

test('the Writer and the Reviewer use the same letter length', () => {
  for (const [f, name] of [['workflows/20_writer.json', 'Write Draft'], ['workflows/21_reviewer.json', 'Check Claims']]) {
    const prompt = parsed[f].nodes.find((n) => n.name === name).parameters.messages.messageValues[0].message;
    assert.match(prompt, /150 to 350 words/, f);
    assert.doesNotMatch(prompt, /\b(180|200)\b/, f);
  }
});
