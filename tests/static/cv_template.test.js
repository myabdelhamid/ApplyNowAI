// The CV layout and the one-page loop, without LaTeX. Numbers like C29 are items of the CV checklist.
const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeTex, toTex } = require('../../cv-renderer/template');
const { fitOnePage } = require('../../cv-renderer/fit');
const john = require('../fixtures/cv/john_render.json');

const LEVELS = [1, 2, 3, 4];
const NOW = new Date('2026-12-22');
const copy = () => structuredClone(john);
const headings = (tex) => [...tex.matchAll(/\\section\{([^}]*)\}/g)].map((m) => m[1]);
const bulletIds = (cv) => cv.experience.flatMap((job) => job.bullets.map((b) => b.id));

// A compiler stand-in: the page count depends only on what it's given.
const fakeCompile = (pages) => {
  let calls = 0;
  return async (tex) => ({ pdf: Buffer.from('pdf'), pages: pages(++calls, tex) });
};

test('special characters are printed, never run', () => {
  const out = escapeTex('C# R&D 100% a_b ~ $5 {x} ^ \\input{/etc/passwd}');
  for (const part of ['C\\#', 'R\\&D', '100\\%', 'a\\_b', '\\textasciitilde{}', '\\$5', '\\{x\\}', '\\textasciicircum{}', '\\textbackslash{}input\\{']) {
    assert.ok(out.includes(part), `missing ${part} in ${out}`);
  }
  assert.doesNotMatch(out, /\\input/);
});

test('every text field is escaped', () => {
  const cv = copy();
  const bad = '\\input{x}';
  cv.name = cv.headline = cv.summary = bad;
  cv.contact = cv.education = cv.certifications = cv.languages = [bad];
  cv.skills = [{ group: bad, items: [bad] }];
  Object.assign(cv.experience[0], { title: bad, employer: bad, location: bad, start: bad, end: bad });
  cv.experience[0].bullets[0].text = bad;
  Object.assign(cv.projects[0], { name: bad, context: bad });
  cv.projects[0].bullets[0].text = bad;
  assert.doesNotMatch(toTex(cv, 1, NOW), /\\input/);
});

test('each level uses its spacing (C29 to C35)', () => {
  const expected = {
    1: ['margin=0.75in', '\\fontsize{11}{13.2}', '\\linespread{1.15}', '\\titlespacing*{\\section}{0pt}{12pt}{4pt}', '\\newcommand{\\jobgap}{\\vspace{8pt}}', 'itemsep=3pt'],
    2: ['margin=0.7in', '\\fontsize{10.5}{12.6}', '\\linespread{1.1}', '\\titlespacing*{\\section}{0pt}{10pt}{4pt}', '\\newcommand{\\jobgap}{\\vspace{6pt}}', 'itemsep=2pt'],
    3: ['margin=0.6in', '\\fontsize{10.5}{12.6}', '\\linespread{1.08}', '\\titlespacing*{\\section}{0pt}{8pt}{3pt}', '\\newcommand{\\jobgap}{\\vspace{5pt}}', 'itemsep=1.5pt'],
    4: ['margin=0.5in', '\\fontsize{10}{12}', '\\linespread{1.05}', '\\titlespacing*{\\section}{0pt}{6pt}{3pt}', '\\newcommand{\\jobgap}{\\vspace{4pt}}', 'itemsep=1pt'],
  };
  for (const level of LEVELS) {
    const tex = toTex(john, level, NOW);
    for (const part of expected[level]) assert.ok(tex.includes(part), `level ${level}: missing ${part}`);
  }
});

test('jobs are separated by the job gap', () => {
  assert.equal(toTex(john, 1, NOW).match(/^\\jobgap$/gm).length, 1);
});

test('name, headings and job titles stand out (C36)', () => {
  for (const level of LEVELS) {
    const tex = toTex(john, level, NOW);
    assert.match(tex, /\\fontsize\{18\}\{[\d.]+\}\\selectfont\\bfseries John Doe/);
    assert.match(tex, /\\titleformat\{\\section\}\{\\bfseries\\fontsize\{12\}\{[\d.]+\}\\selectfont\}.*\\titlerule/);
    assert.match(tex, /\\textbf\{Junior Software Engineer\}/);
  }
});

test('one plain A4 column (C37)', () => {
  for (const level of LEVELS) {
    const tex = toTex(john, level, NOW);
    assert.match(tex, /a4paper/);
    assert.match(tex, /\\pagestyle\{empty\}/);
    assert.match(tex, /\\raggedright/);
    assert.doesNotMatch(tex, /tabular|multicol|twocolumn|includegraphics|fancyhdr|fontawesome|\\color/);
  }
});

test('font has joined letters off (C38)', () => {
  for (const level of LEVELS) assert.ok(toTex(john, level, NOW).includes('\\setmainfont{texgyreheros}[Extension=.otf, UprightFont=*-regular, BoldFont=*-bold, Ligatures=NoCommon]'));
});

test('dates are written like "March 2023 – present" (C39)', () => {
  assert.match(toTex(john, 1, NOW), /\\hfill March 2023 – present/);
  const cv = copy();
  Object.assign(cv.experience[0], { start: '03/2023', end: 'Present' });
  Object.assign(cv.experience[1], { start: 'Spring 2021', end: 'Feb 2023' });
  const tex = toTex(cv, 1, NOW);
  assert.match(tex, /\\hfill March 2023 – present/);
  assert.match(tex, /\\hfill Spring 2021 – February 2023/);
});

test('sections come in the standard order, and empty ones are left out (C40)', () => {
  assert.deepEqual(headings(toTex(john, 1, NOW)), ['Summary', 'Experience', 'Projects', 'Skills', 'Education', 'Certifications', 'Languages']);
  const cv = { ...copy(), projects: [], certifications: [] };
  assert.deepEqual(headings(toTex(cv, 1, NOW)), ['Summary', 'Experience', 'Skills', 'Education', 'Languages']);
});

test('education comes first with less than a year of experience (C41)', () => {
  const cv = copy();
  cv.experience = [{ ...cv.experience[0], start: 'July 2026', end: 'present' }];
  assert.deepEqual(headings(toTex(cv, 1, NOW)).slice(0, 3), ['Summary', 'Education', 'Experience']);
  // Dates that can't be read never move the section.
  cv.experience[0].start = 'Spring 2026';
  assert.deepEqual(headings(toTex(cv, 1, NOW)).slice(0, 2), ['Summary', 'Experience']);
});

test('the first level that fits is used, and nothing is dropped (C42)', async () => {
  const r = await fitOnePage(john, fakeCompile((call) => (call <= 2 ? 2 : 1)));
  assert.equal(r.fits, true);
  assert.equal(r.level, 3);
  assert.deepEqual(r.dropped, []);
  assert.ok(r.tex.includes('margin=0.6in'));
});

// Two pages until only `max` bullets are left.
const fitsWith = (max) => fakeCompile((call, tex) => (tex.match(/\\item\{\}/g).length > max ? 2 : 1));

test('then the least relevant bullets go, and no more than needed (C43)', async () => {
  const r = await fitOnePage(john, fitsWith(6));
  assert.equal(r.fits, true);
  assert.equal(r.level, 4);
  assert.deepEqual(r.dropped, ['exp1.b4', 'exp2.b3']);
  assert.doesNotMatch(r.tex, /Mentored|raised backend coverage/);
  assert.equal(bulletIds(john).length, 7, 'the input was changed');
});

test('with equal relevance, the later bullet goes first (C43)', async () => {
  const cv = copy();
  for (const part of [...cv.experience, ...cv.projects]) for (const b of part.bullets) b.relevance = 50;
  assert.deepEqual((await fitOnePage(cv, fitsWith(7))).dropped, ['prj1.b1']);
});

test('a very long CV needs few compiles, and the result matches its PDF', async () => {
  const cv = copy();
  cv.experience[0].bullets = Array.from({ length: 60 }, (_, i) => ({ id: `exp1.b${i + 1}`, text: `Bullet ${i + 1}.`, relevance: 100 - i, sources: [] }));
  let calls = 0;
  const compile = fakeCompile((call, tex) => ((calls = call), tex.match(/\\item\{\}/g).length > 17 ? 2 : 1));
  const r = await fitOnePage(cv, async (tex) => ({ ...(await compile(tex)), pdf: tex }));
  assert.equal(r.pdf, r.tex);
  assert.equal(r.tex.match(/\\item\{\}/g).length, 17);
  assert.ok(calls <= 12, `${calls} compiles`);
});

test('a CV that never fits gives no PDF, and every job keeps a bullet (C43, C44)', async () => {
  const r = await fitOnePage(john, fakeCompile(() => 2));
  assert.equal(r.fits, false);
  assert.equal(r.pdf, null);
  assert.equal(r.level, 4);
  assert.deepEqual(bulletIds(john).filter((id) => !r.dropped.includes(id)), ['exp1.b1', 'exp2.b2']);
});

test('a bullet that starts with a bracket keeps it', () => {
  const cv = copy();
  cv.experience[0].bullets[0].text = '[Internal tool] Built it.';
  assert.match(toTex(cv, 1, NOW), /\\item\{\}\[Internal tool\] Built it\./);
});

test('accents are joined, and invisible and control characters are removed', () => {
  assert.equal(escapeTex('cafe\u0301 ser\u00advice\u200b\u0007 a\tb'), 'café service a b');
});

test('spare skills go before any bullet, and no more than needed (C43)', async () => {
  const cv = { ...copy(), skills: [{ group: 'Tools', items: ['Docker', 'Pottery', 'Chess'] }], spare_skills: ['Chess', 'Pottery'] };
  const one = await fitOnePage(cv, fakeCompile((call, tex) => (tex.includes('Chess') ? 2 : 1)));
  assert.deepEqual([one.fits, one.dropped_skills, one.dropped], [true, ['Chess'], []]);
  assert.match(one.tex, /Docker, Pottery/);
  const both = await fitOnePage(cv, fitsWith(6));
  assert.deepEqual([both.dropped_skills, both.dropped], [['Chess', 'Pottery'], ['exp1.b4', 'exp2.b3']]);
  assert.deepEqual((await fitOnePage(cv, fakeCompile(() => 1))).dropped_skills, []);
});
