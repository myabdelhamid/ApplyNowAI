// Runs while the image is built: compiling once at every level downloads and stores all the LaTeX files,
// so the running service never needs the internet.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { toTex } = require('./template');

const bullets = [{ id: 'b1', text: 'Office, C# & R&D – 100% „Größe“ é ~ ^ \\ {x} $5 a_b', relevance: 1, sources: [] }];
const cv = {
  name: 'Sample', headline: 'Sample', contact: ['sample@example.com'], summary: 'Sample.',
  experience: [1, 2].map((n) => ({ id: `exp${n}`, title: 'Sample', employer: 'Sample', location: '', start: 'March 2020', end: 'present', bullets })),
  projects: [{ id: 'prj1', name: 'Sample', context: '', bullets }],
  skills: [{ group: 'Sample', items: ['Sample'] }], education: ['Sample'], certifications: ['Sample'], languages: ['Sample'],
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'warmup-'));
for (const level of [1, 2, 3, 4]) {
  fs.writeFileSync(path.join(dir, 'cv.tex'), toTex(cv, level));
  execFileSync('tectonic', ['--untrusted', 'cv.tex'], { cwd: dir, stdio: 'inherit' });
}
fs.rmSync(dir, { recursive: true });
