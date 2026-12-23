// The Cloud Run deploy script, run with fake docker, gcloud and curl: nothing leaves this computer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const STUBS = {
  docker: `echo "docker $*" >> "$LOG"
case "$*" in *psql*count*) echo "$CV_ROWS" ;; *psql*) echo "sql: $(cat | tr '\\n' ' ')" >> "$LOG" ;; esac`,
  gcloud: `echo "gcloud $*" >> "$LOG"
case "$*" in *describe*) echo 123 ;; *"services replace"*) cp "$4" "$SERVICE" ;; esac`,
  curl: `case "$*" in *applypilot-cv*) echo "$CV_ANSWER" ;; *owner/setup*) echo 400 ;; esac`,
  git: 'echo abc1234',
  sleep: '',
};

function deploy(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-'));
  try {
    for (const part of ['deploy/cloud/deploy-cloud-run.sh', 'scripts/import-workflows.sh', 'sql', 'workflows', 'cv-renderer']) {
      fs.cpSync(path.join(root, part), path.join(dir, part), { recursive: true });
    }
    fs.writeFileSync(path.join(dir, 'deploy/cloud/.env.cloud'), [
      'DB_POSTGRESDB_HOST=db.test', 'DB_POSTGRESDB_DATABASE=neondb', 'DB_POSTGRESDB_USER=owner',
      'DB_POSTGRESDB_PASSWORD=db-secret', 'N8N_ENCRYPTION_KEY=key-secret', 'APPLYPILOT_GCP_PROJECT=my-project',
    ].join('\n'));
    fs.mkdirSync(path.join(dir, 'bin'));
    for (const [name, body] of Object.entries(STUBS)) fs.writeFileSync(path.join(dir, 'bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    const file = (name) => path.join(dir, name);
    const r = spawnSync('bash', [file('deploy/cloud/deploy-cloud-run.sh')], {
      encoding: 'utf8',
      env: { PATH: `${file('bin')}:${process.env.PATH}`, LOG: file('log'), SERVICE: file('service'), CV_ANSWER: 'This CV is not here.', CV_ROWS: '1', ...env },
    });
    const open = (name) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : '');
    return { ...r, log: open('log'), service: open('service') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const ok = deploy();
const [n8n, renderer] = ok.service.split(/^ {8}- name: /m).slice(1);

test('it pushes the image, updates the tables, imports every workflow, then deploys', () => {
  assert.equal(ok.status, 0, ok.stderr);
  const order = ['buildx build --platform=linux/amd64', 'sql: ', 'import:workflow', 'publish:workflow', 'services replace'].map((s) => ok.log.indexOf(s));
  assert.ok(order.every((at) => at >= 0), `a step is missing: ${order}\n${ok.log}`);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  for (const f of ['40_cv_reader', '41_cv_questions', '42_cv_tailor', '43_cv_file', '44_cv_answers']) {
    assert.ok(ok.log.includes(`import:workflow --input=/repo/workflows/${f}.json`), f);
    assert.ok(ok.log.includes(`publish:workflow --id=${JSON.parse(read(`workflows/${f}.json`)).id}`), f);
  }
  for (const table of ['cv_master', 'cv_files', 'profile_docs']) assert.match(ok.log, new RegExp(`sql: .*CREATE TABLE IF NOT EXISTS ${table}`));
});

test('the internet reaches n8n only, and n8n reaches the PDF service', () => {
  assert.match(n8n, /^n8n\n/);
  assert.match(n8n, /containerPort: 5678/);
  assert.match(n8n, /APPLYPILOT_CV_RENDERER_URL, value: "http:\/\/localhost:8080"/);
  assert.match(renderer, /^cv-renderer\n/);
  assert.doesNotMatch(renderer, /ports:|containerPort/);
  assert.match(renderer, /cv-renderer:abc1234/);
  assert.match(ok.service, /container-dependencies: '\{"n8n":\["cv-renderer"\]\}'/);
});

test('download links use the public address', () => {
  assert.match(n8n, /name: WEBHOOK_URL, value: "https:\/\/applynowai-n8n-123\.europe-west1\.run\.app\/"/);
});

test('no password is in the service file, a command or the output', () => {
  for (const text of [ok.service, ok.log, ok.stdout, ok.stderr]) assert.doesNotMatch(text, /db-secret|key-secret/);
});

test('it fails when download links are broken, and says when the CV is not loaded', () => {
  assert.equal(deploy({ CV_ANSWER: '{"code":404}' }).status, 1);
  assert.match(deploy({ CV_ROWS: '0' }).stdout, /run 00 Ingest Profile/);
  assert.doesNotMatch(ok.stdout, /Ingest/);
});

test('the PDF service finds its LaTeX files whatever HOME is', () => {
  assert.match(read('cv-renderer/Dockerfile'), /ENV TECTONIC_CACHE_DIR=\/home\/node\/\.cache\/tectonic[\s\S]*RUN node warmup\.js/);
});
