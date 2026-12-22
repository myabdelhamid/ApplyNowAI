// Every rule of the CV checklist that code checks, run on the code of 42 CV Tailor without n8n or a model.
// Numbers like C16 are items of the checklist.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fixture = (name) => require(`../fixtures/cv/${name}.json`);
const { posting, match } = fixture('en_engineer_match');

const load = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', file), 'utf8'));
const tailor = load('42_cv_tailor.json');
const run = (name, json, nodes = {}, extra = {}) => new Function('$json', '$', ...Object.keys(extra), tailor.nodes.find((n) => n.name === name).parameters.jsCode)(
  json, (n) => ({ isExecuted: n in nodes, first: () => ({ json: nodes[n] }), last: () => ({ json: nodes[n] }) }), ...Object.values(extra))[0].json;

const QUESTIONS = ['Kubernetes', 'Kafka', 'Terraform'].map((skill, i) => ({ n: i + 1, skill, requirement: match.gaps[i], priority: i ? 'preferred' : 'required' }));
const input = (over = {}) => ({ posting, match, cv: structuredClone(fixture('john_master')), questions: QUESTIONS, message: 'none', session_id: 's', ...over });
// said: what the model read from the message, as [n, answer, description].
const answers = (data, said = []) => run('Check Answers', { output: { answers: said.map(([n, answer, description = '']) => ({ n, answer, description })) } }, { 'When Executed by Another Workflow': data });

const KAFKA = 'used it at Cargoline to send tracking events';
const kafkaInput = () => input({ message: `1 no, 2 yes: ${KAFKA}, 3 yes` });
const kafkaSaid = [[1, 'no'], [2, 'yes', KAFKA], [3, 'yes']];
const kafkaBullet = { text: 'Sent tracking events with Kafka.', relevance: 80, sources: ['answer:2'], why: '' };

// The model's content with the CV's own wording, changed by edit().
function content(data, edit = () => {}) {
  const c = {
    summary: { text: data.cv.summary, sources: ['summary'], why: '' },
    experience: data.cv.experience.map((job) => ({ id: job.id, bullets: job.bullets.map((b, i) => ({ text: b.text, relevance: 90 - i, sources: [b.id], why: '' })) })),
    projects: [],
    skills: data.cv.skills.map((s) => ({ group: s.group, items: [...s.items] })),
  };
  edit(c);
  return c;
}
const verdictsFor = (r, failed = {}) => [...r.to_judge, ...r.projects_to_judge].map((x) => ({ line: x.line, failed: (failed[x.line] ?? []).map((item) => ({ item, reason: 'test' })) }));
// Checks the content twice, as the workflow does: before and after the second model's verdicts.
function check(data, edit, { said = [], failed } = {}) {
  const read = answers(data, said);
  const c = content(data, edit);
  const nodes = { 'When Executed by Another Workflow': data, 'Check Answers': read };
  const first = run('Check Content', { content: c, verdicts: null }, nodes);
  return run('Check Content', { content: c, verdicts: verdictsFor(first, failed) }, nodes);
}
const job = (r, i) => r.render.experience[i].bullets;
const texts = (r) => [r.render.summary, ...r.render.experience.flatMap((j) => j.bullets.map((b) => b.text)), ...r.render.projects.flatMap((p) => p.bullets.map((b) => b.text))].join('\n');
const skillsOf = (r) => r.render.skills.flatMap((s) => s.items);
const result = (r, item) => r.checklist.find((x) => x.item === item).result;
const original = (i, b) => fixture('john_master').experience[i].bullets[b].text;

// One changed line that must go back to the CV's wording.
function fallsBack(item, text, over = {}) {
  const r = check(input(over.data), (c) => { c.experience[0].bullets[0].text = text; if (over.sources) c.experience[0].bullets[0].sources = over.sources; });
  assert.equal(job(r, 0)[0].text, original(0, 0));
  assert.equal(result(r, item), 'fell_back');
  return r;
}

test('unchanged content passes, and the checklist has every item once', () => {
  const r = check(input());
  assert.deepEqual(r.checklist.map((x) => x.item), Array.from({ length: 28 }, (_, i) => i + 1));
  assert.ok(r.checklist.every((x) => ['pass', 'not_applicable'].includes(x.result)), JSON.stringify(r.checklist.filter((x) => !['pass', 'not_applicable'].includes(x.result))));
  assert.equal(r.render.name, 'John Doe');
});

test('answers: no answer means no, and "none" answers everything (C8)', () => {
  assert.deepEqual(answers(input({ message: '2 yes' }), [[2, 'yes']]).answers.map((a) => a.has), [false, true, false]);
  const none = answers(input({ message: 'None.' }));
  assert.equal(none.status, 'ok');
  assert.deepEqual(none.answers.map((a) => a.has), [false, false, false]);
});

test('an unclear answer is asked again', () => {
  const r = answers(input({ message: '1 maybe' }), [[1, 'unclear']]);
  assert.equal(r.status, 'unclear');
  assert.match(r.reply, /1\. Kubernetes/);
  assert.doesNotMatch(r.reply, /Kafka/);
});

test('a description must be in the message, and is cut at 300 characters (C27)', () => {
  const long = `at Cargoline ${'x'.repeat(337)}`;
  assert.equal(answers(input({ message: '2 yes: at Cargoline' }), [[2, 'yes', 'led Kafka for 50 people']]).answers[1].description, '');
  const cut = answers(input({ message: `2 yes: ${long}` }), [[2, 'yes', long]]);
  assert.equal(cut.answers[1].description, long.slice(0, 300));
  assert.match(cut.note, /300/);
});

test('an answer belongs to the job or project it names, never to a guess (C10, C11)', () => {
  const place = (d, data = {}) => answers(input({ message: `2 yes: ${d}`, ...data }), [[2, 'yes', d]]).answers[1].place;
  assert.equal(place('used it at cargoline'), 'exp1');
  assert.equal(place('for the Shipment ETA service'), 'prj1');
  assert.equal(place('used it for event streaming'), '');
  const twice = structuredClone(fixture('john_master'));
  twice.experience[1].employer = 'Cargoline B.V. (fictional)';
  assert.equal(place('used it at Cargoline', { cv: twice }), '');
  assert.equal(place('as Junior Software Engineer at Cargoline', { cv: twice }), 'exp2');
});

test('bullets are sorted by relevance (C3)', () => {
  const r = check(input(), (c) => c.experience[0].bullets.forEach((b, i) => { b.relevance = 10 + i; }));
  assert.deepEqual(job(r, 0).map((b) => b.id), ['exp1.b4', 'exp1.b3', 'exp1.b2', 'exp1.b1']);
  assert.equal(result(r, 3), 'fixed');
});

test('5 bullets for the closest job, 4 for the others, and never none (C4)', () => {
  const data = input({ cv: structuredClone(fixture('john_long')) });
  const r = check(data);
  assert.deepEqual(r.render.experience.map((j) => j.bullets.length), [5, 4]);
  assert.equal(result(r, 4), 'dropped');
  assert.ok(r.left_out.some((x) => x.id === 'exp1.b8'));
  const empty = check(input(), (c) => { c.experience[1].bullets = []; });
  assert.deepEqual(job(empty, 1).map((b) => b.id), ['exp2.b1']);
  assert.equal(result(empty, 4), 'fixed');
});

test('an answered skill is in one bullet only, plus Skills (C7)', () => {
  const r = check(kafkaInput(), (c) => {
    c.experience[0].bullets.push(kafkaBullet);
    c.experience[0].bullets[0].text = 'Built 12 REST APIs in Python (FastAPI) and Kafka.';
    c.summary.text = 'Backend engineer with 5 years of experience and Kafka skills.';
  }, { said: kafkaSaid });
  assert.equal(texts(r).match(/Kafka/g).length, 1);
  assert.equal(skillsOf(r).filter((s) => s === 'Kafka').length, 1);
  assert.equal(result(r, 7), 'dropped');
});

test('a "no" never reaches the CV (C8)', () => {
  const r = check(input(), (c) => {
    c.experience[0].bullets[2].text = 'Introduced Docker and Kubernetes environments used by 3 teams.';
    c.skills[3].items.push('Kubernetes');
  });
  assert.doesNotMatch(texts(r) + skillsOf(r), /Kubernetes/);
  assert.equal(result(r, 8), 'dropped');
});

test('a "yes" without a description is only a skill (C9)', () => {
  const r = check(kafkaInput(), (c) => c.experience[0].bullets.push(kafkaBullet, { ...kafkaBullet, text: 'Managed servers with Terraform.', sources: ['answer:3'] }), { said: kafkaSaid });
  assert.doesNotMatch(texts(r), /Terraform/);
  assert.ok(skillsOf(r).includes('Terraform'));
  assert.equal(result(r, 9), 'dropped');
});

test('a bullet moves to the job its answer names (C10)', () => {
  const r = check(kafkaInput(), (c) => c.experience[1].bullets.push(kafkaBullet), { said: kafkaSaid });
  assert.ok(job(r, 0).some((b) => b.text === kafkaBullet.text));
  assert.ok(!job(r, 1).some((b) => /Kafka/.test(b.text)));
  assert.equal(result(r, 10), 'fixed');
});

test('a description that names no job is only a skill, and the reply says why (C11)', () => {
  const d = 'used it for event streaming';
  const r = check(input({ message: `2 yes: ${d}` }), (c) => c.experience[0].bullets.push(kafkaBullet), { said: [[2, 'yes', d]] });
  assert.doesNotMatch(texts(r), /Kafka/);
  assert.ok(skillsOf(r).includes('Kafka'));
  assert.equal(result(r, 11), 'dropped');
  assert.match(r.skills_only.join(), /Kafka/);
});

test('a bullet has at most 200 characters (C16)', () => fallsBack(16, `Built REST APIs ${'x'.repeat(185)}`));
test('no "I" or "my" (C17)', () => fallsBack(17, 'In Python, I built 12 REST APIs.'));
test('no banned phrase (C18)', () => fallsBack(18, 'Built 12 REST APIs in synergy with the team.'));
test('no 8 words in a row from the posting (C21)', () => fallsBack(21, 'Build and maintain REST APIs for our dispatch platform.'));
test('every line needs a source (C23)', () => {
  const r = check(input(), (c) => c.experience[0].bullets.push({ text: 'Built a new thing.', relevance: 99, sources: [], why: '' }));
  assert.doesNotMatch(texts(r), /new thing/);
  assert.equal(result(r, 23), 'dropped');
});
test('a bullet can not borrow from another job (C23)', () => fallsBack(23, 'Built 12 REST APIs and order-processing features.', { sources: ['exp1.b1', 'exp2.b1'] }));
test('every number is in the source (C24)', () => fallsBack(24, 'Built 15 REST APIs in Python (FastAPI).'));

test('"I/O" and wording that was already in the CV are fine (C17, C18)', () => {
  const cv = structuredClone(fixture('john_master'));
  cv.experience[0].bullets[0].text = 'As a team player I built 12 REST APIs with fast disk I/O.';
  const r = check(input({ cv }), (c) => { c.experience[0].bullets[1].text = 'Cut disk I/O in PostgreSQL.'; });
  assert.equal(job(r, 0)[0].text, cv.experience[0].bullets[0].text);
  assert.equal(job(r, 0)[1].text, 'Cut disk I/O in PostgreSQL.');
});

test('employers and dates always come from the CV (C22)', () => {
  const r = check(input(), (c) => Object.assign(c.experience[0], { employer: 'Globex', start: 'January 2020' }));
  assert.equal(r.render.experience[0].employer, 'Cargoline B.V. (fictional)');
  assert.equal(r.render.experience[0].start, 'March 2023');
  assert.equal(result(r, 22), 'fixed');
});

test('a skill without proof is removed, and no original skill is lost (C26)', () => {
  const r = check(input(), (c) => { c.skills = [{ group: 'Tools', items: ['Go', 'Python'] }]; });
  assert.ok(!skillsOf(r).includes('Go'));
  assert.deepEqual([...skillsOf(r)].sort(), fixture('john_master').skills.flatMap((s) => s.items).sort());
  assert.equal(result(r, 26), 'dropped');
});

test("the second model's verdict restores the original line, and a missing verdict does too", () => {
  const text = 'Ran 12 services on the shipment platform.';
  const edit = (c) => { c.experience[0].bullets[0].text = text; };
  const r = check(input(), edit, { failed: { 'exp1.b1': [25] } });
  assert.equal(job(r, 0)[0].text, original(0, 0));
  assert.equal(result(r, 25), 'fell_back');
  const data = input();
  const nodes = { 'When Executed by Another Workflow': data, 'Check Answers': answers(data) };
  assert.equal(job(run('Check Content', { content: content(data, edit), verdicts: [] }, nodes), 0)[0].text, original(0, 0));
});

test('a line that fails two items is put back once, and both say so', () => {
  const r = check(input(), (c) => { c.experience[0].bullets[0].text = 'Ran 12 services on the platform.'; }, { failed: { 'exp1.b1': [19, 25] } });
  assert.deepEqual([result(r, 19), result(r, 25)], ['fell_back', 'fell_back']);
  assert.equal(job(r, 0).filter((b) => b.text === original(0, 0)).length, 1);
});

test('a project without a use for this job is left out, and named (C5)', () => {
  const data = input({ cv: structuredClone(fixture('john_long')) });
  const add = (c) => { c.projects = data.cv.projects.map((p) => ({ id: p.id, bullets: p.bullets.map((b) => ({ text: b.text, relevance: 50, sources: [b.id], why: '' })) })); };
  const r = check(data, add, { failed: { prj2: [5] } });
  assert.deepEqual(r.render.projects.map((p) => p.id), ['prj1']);
  assert.equal(result(r, 5), 'dropped');
  assert.ok(r.left_out.some((x) => /Pottery/.test(x.text)));
});

test('the stored CV is not changed (C28)', () => {
  const data = kafkaInput();
  const before = structuredClone(data.cv);
  check(data, (c) => c.experience[0].bullets.push(kafkaBullet), { said: kafkaSaid });
  assert.deepEqual(data.cv, before);
});

// The part after the PDF service.
const john = fixture('john_render');
const goodText = [john.name, ...john.experience.flatMap((j) => [j.employer, ...j.bullets.map((b) => b.text)]), ...john.projects.flatMap((p) => p.bullets.map((b) => b.text))].join('\n');
const pdfCheck = (rendered, runIndex = 0) => run('Check PDF', rendered, { 'Check Content': { render: john } }, { $runIndex: runIndex }).status;
const made = { fits: true, level: 1, dropped: [], pages: 1, tex: 'x', pdf_base64: 'x', text: goodText };

test('the PDF text is checked, with one retry (C44, C45)', () => {
  assert.equal(pdfCheck(made), 'done');
  assert.equal(pdfCheck({ ...made, text: goodText.replace('Shopwise', '') }), 'retry');
  assert.equal(pdfCheck({ ...made, text: goodText.replace('Shopwise', '') }, 1), 'failed');
  assert.equal(pdfCheck({ ...made, text: `${goodText} oﬃce` }, 1), 'failed');
  assert.equal(pdfCheck({ ...made, fits: false, pdf_base64: null }), 'too_long');
  // An almost empty PDF is a broken one, not a font problem.
  assert.equal(pdfCheck({ ...made, text: 'John Doe' }, 1), 'failed');
  assert.equal(pdfCheck({ error: 'connect ECONNREFUSED' }), 'failed');
});

test('the writer gets the whole checklist, each item once', () => {
  const prompt = tailor.nodes.find((n) => n.name === 'Write CV').parameters.messages.messageValues[0].message;
  assert.deepEqual([...prompt.matchAll(/\bC(\d+)\b/g)].map((m) => Number(m[1])), Array.from({ length: 46 }, (_, i) => i + 1));
});

test('only 42 CV Tailor knows about test content', () => {
  const dir = path.join(__dirname, '..', '..', 'workflows');
  const users = fs.readdirSync(dir).filter((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes('test_content'));
  assert.deepEqual(users, ['42_cv_tailor.json']);
});

test('names with # and + work in answers, lines and skills', () => {
  const questions = ['C#', 'C++'].map((skill, i) => ({ n: i + 1, skill, requirement: skill, priority: 'required' }));
  const d = 'used it at Cargoline to build a label printer';
  const data = input({ questions, message: `1 yes: ${d}, 2 no` });
  const r = check(data, (c) => {
    c.experience[0].bullets.push({ text: 'Built a label printer in C#.', relevance: 80, sources: ['answer:1'], why: '' });
    c.skills[0].items.push('C++');
  }, { said: [[1, 'yes', d], [2, 'no']] });
  assert.match(texts(r), /label printer in C#/);
  assert.ok(skillsOf(r).includes('C#'));
  assert.ok(!skillsOf(r).includes('C++'));
});

test('a clear "no" wins, whatever the model read (C8)', () => {
  const wrong = [[1, 'yes'], [2, 'yes'], [3, 'yes']];
  const has = (message) => answers(input({ message }), wrong).answers.map((a) => a.has);
  assert.deepEqual(has('1 no, 2 yes, 3 yes'), [false, true, true]);
  assert.deepEqual(has('1. Yes\n2. No\n(3) no.'), [true, false, false]);
  assert.deepEqual(has('1 yes: moved 3 apps, 2 no longer in use, 2 yes, 3 yes'), [true, true, true]);
});

test('"none of them" answers everything', () => {
  const r = answers(input({ message: 'None of them.' }));
  assert.deepEqual([r.status, r.answers.map((a) => a.has)], ['ok', [false, false, false]]);
});

test('a verdict with an unknown item number is not a pass (C25)', () => {
  const r = check(input(), (c) => { c.experience[0].bullets[0].text = 'Led 12 REST APIs.'; }, { failed: { 'exp1.b1': [24] } });
  assert.equal(job(r, 0)[0].text, original(0, 0));
});

// The end of a run where every answer was yes.
const finish = (gaps, over = {}) => {
  const questions = [{ n: 1, skill: 'Kafka', requirement: gaps[0], priority: 'required' }];
  const data = input({ questions, message: '1 yes', match: { ...match, matched: [], gaps }, ...over });
  const checked = check(data, () => {}, { said: [[1, 'yes']] });
  return run('Finish', {}, { 'When Executed by Another Workflow': data, 'Check Answers': answers(data, [[1, 'yes']]), 'Check Content': checked, 'Check PDF': { ...made, status: 'done', tries: 1, ...over.pdf }, 'Store CV': { id: 'x' } }, { $env: {} });
};

test('a yes closes only the requirement it settles completely (C13)', () => {
  assert.deepEqual(finish(['Experience with Kafka']).gaps, []);
  const degree = "Master's degree and experience with Kafka";
  const r = finish([degree], { still_open: [degree] });
  assert.deepEqual([r.gaps, r.coverage_after], [[degree], 0]);
  assert.deepEqual(finish(['At least three years of Kafka']).gaps, ['At least three years of Kafka']);
});

test('characters the PDF font lacks get their own message, with the line (C45)', () => {
  const cv = structuredClone(john);
  cv.experience[0].bullets[0].text = 'Built the Привет service.';
  const text = goodText.replace(john.experience[0].bullets[0].text, 'Built the \uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD service.');
  const r = run('Check PDF', { ...made, text }, { 'Check Content': { render: cv } }, { $runIndex: 0 });
  assert.equal(r.status, 'unreadable');
  const reply = finish(['Kafka'], { pdf: { ...r, dropped: [] } }).reply;
  assert.match(reply, /Built the Привет service\./);
  assert.doesNotMatch(reply, /in a minute|Download/);
});

test('accents and invisible characters from a Mac do not fail the PDF check (C45)', () => {
  const cv = structuredClone(john);
  cv.experience[0].bullets[0].text = 'Built the cafe\u0301 ser\u00advice\u200b.';
  const text = goodText.replace(john.experience[0].bullets[0].text, 'Built the café service.');
  assert.equal(run('Check PDF', { ...made, text }, { 'Check Content': { render: cv } }, { $runIndex: 0 }).status, 'done');
});
