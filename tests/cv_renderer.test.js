// The PDF service, running in Docker. Numbers like C42 are items of the CV checklist.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const john = require('./fixtures/cv/john_render.json');

const ROOT = path.join(__dirname, '..');
const docker = (args, input) => execFileSync('docker', args, { cwd: ROOT, input, encoding: 'utf8', maxBuffer: 20e6, stdio: ['pipe', 'pipe', 'pipe'] });
const copy = () => structuredClone(john);
const flat = (text) => text.replace(/\s+/g, ' ');

// The service has no published port, so the request is sent from inside its own container.
const CLIENT = `
let body = '';
process.stdin.on('data', (d) => (body += d)).on('end', async () => {
  const r = await fetch('http://localhost:8080/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  console.log(JSON.stringify({ status: r.status, body: await r.json() }));
});`;
const viaCompose = (body) => JSON.parse(docker(['compose', 'exec', '-T', 'cv-renderer', 'node', '-e', CLIENT], body));
const render = (cv) => {
  const r = viaCompose(JSON.stringify(cv));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

test("John's CV is one readable page (C38, C40, C42, C45)", () => {
  const r = render(john);
  assert.equal(r.fits, true);
  assert.equal(r.pages, 1);
  assert.equal(Buffer.from(r.pdf_base64, 'base64').subarray(0, 5).toString(), '%PDF-');
  const text = flat(r.text);
  const kept = john.experience.flatMap((job) => job.bullets).filter((b) => !r.dropped.includes(b.id));
  for (const part of [john.name, ...john.experience.map((job) => job.employer), ...kept.map((b) => b.text)]) {
    assert.ok(text.includes(flat(part)), `missing from the PDF: ${part}`);
  }
  assert.doesNotMatch(r.text, /[ﬀﬁﬂﬃﬄ]/);
  const found = ['Summary', 'Experience', 'Projects', 'Skills', 'Education', 'Certifications', 'Languages'].map((name) => r.text.search(new RegExp(`^${name}$`, 'm')));
  assert.ok(found.every((at) => at >= 0), `a heading is missing: ${found}`);
  assert.deepEqual(found, [...found].sort((a, b) => a - b));
});

test('special characters are printed, and no LaTeX command runs', () => {
  const cv = copy();
  const odd = 'C# and R&D, 100% of a_b ~ $5 {x} ^ \\input{/etc/passwd} „Größe“ -- "quoted"';
  cv.experience[0].bullets[0].text = odd;
  const text = flat(render(cv).text);
  assert.ok(text.includes(odd), text);
  assert.doesNotMatch(text, /root:/);
});

test('brackets, split accents and invisible characters stay readable', () => {
  const cv = copy();
  cv.experience[0].bullets[0].text = '[Internal tool] Built a cafe\u0301 ser\u00advice\u200b.';
  cv.experience[0].bullets[1].text = '[Unclosed bracket';
  const text = flat(render(cv).text);
  assert.ok(text.includes('[Internal tool] Built a café service.'), text);
  assert.ok(text.includes('[Unclosed bracket'), text);
});

test('a long CV loses its least relevant bullets and stays one page (C43)', () => {
  const cv = copy();
  for (const job of cv.experience) {
    job.bullets = Array.from({ length: 25 }, (_, i) => ({ ...job.bullets[0], id: `${job.id}.b${i + 1}`, relevance: 100 - i }));
  }
  const r = render(cv);
  assert.equal(r.fits, true);
  assert.equal(r.pages, 1);
  assert.equal(r.level, 4);
  assert.ok(r.dropped.length > 0);
  // The text belongs to the PDF that is returned, not to another try.
  assert.equal(r.text.match(/•/g).length, r.tex.match(/^\\item\{\}/gm).length);
});

test('a CV that can never fit gives no PDF (C44)', () => {
  const cv = { ...copy(), summary: 'Far too much text for one page. '.repeat(400) };
  const r = render(cv);
  assert.equal(r.fits, false);
  assert.equal(r.pdf_base64, null);
});

test('bad requests get a clear error, and the service stays up', () => {
  assert.equal(viaCompose('not json').status, 400);
  assert.equal(viaCompose('{}').status, 400);
  assert.equal(viaCompose(JSON.stringify({ ...john, summary: 'x'.repeat(110 * 1024) })).status, 413);
  assert.equal(render(john).pages, 1);
});

test('it works without internet access and not as root', () => {
  const image = docker(['compose', 'images', '-q', 'cv-renderer']).trim();
  const id = docker(['run', '-d', '--rm', '--network', 'none', image]).trim();
  try {
    assert.notEqual(docker(['exec', id, 'id', '-u']).trim(), '0');
    const wait = "const go=async(n)=>{try{await fetch('http://localhost:8080/health')}catch(e){if(!n)throw e;await new Promise(r=>setTimeout(r,200));return go(n-1)}};go(50)";
    docker(['exec', id, 'node', '-e', wait]);
    const r = JSON.parse(docker(['exec', '-i', id, 'node', '-e', CLIENT], JSON.stringify(john)));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.pages, 1);
  } finally {
    docker(['stop', '-t', '1', id]);
  }
});
