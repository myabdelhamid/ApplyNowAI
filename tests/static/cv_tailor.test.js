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

// Skills: the job's own skills stay, and the rest goes above 15, lowest score first.
const many = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${String.fromCharCode(65 + i)}`);
// wanted skills are in the posting, others aren't. The others score 1, 2, 3 and so on.
function withSkills(wanted, others, { edit = () => {}, over = {}, said, scored = true } = {}) {
  const cv = structuredClone(fixture('john_master'));
  cv.skills = [{ group: 'Main', items: wanted }, { group: 'Tools', items: others }];
  const data = input({ cv, posting: { ...posting, must_have: [], nice_to_have: [], keywords: wanted.slice(1).concat(wanted.length ? [wanted[0]] : []) }, ...over });
  return check(data, (c) => {
    if (scored) c.skill_scores = [...wanted.map((skill) => ({ skill, relevance: 0 })), ...others.map((skill, i) => ({ skill, relevance: i + 1 }))];
    edit(c);
  }, { said });
}

test('up to 15 skills, nothing is removed', () => {
  const r = withSkills(many('Want', 5), many('Other', 10));
  assert.equal(skillsOf(r).length, 15);
  assert.deepEqual(r.skills_left_out, []);
});

test('above 15, the lowest scores go, and never a skill the job asks for', () => {
  const others = many('Other', 20);
  const r = withSkills(many('Want', 12), others);
  assert.deepEqual(skillsOf(r), [...many('Want', 12), ...others.slice(-3)]);
  // Highest score first, for the reply.
  assert.deepEqual(r.skills_left_out, others.slice(0, 17).reverse());
});

test('a job that asks for 20 of 40 skills keeps those 20', () => {
  const r = withSkills(many('Want', 20), many('Other', 20));
  assert.deepEqual(skillsOf(r), many('Want', 20));
  assert.equal(r.skills_left_out.length, 20);
});

test('a skill counts as asked for with its note, or inside a requirement', () => {
  const r = withSkills([], ['Docker (3 years)', 'AWS basics (EC2, S3)', ...many('Other', 20)], { over: { posting: { ...posting, must_have: ['Good knowledge of Docker'], nice_to_have: [], keywords: ['AWS'] } } });
  for (const s of ['Docker (3 years)', 'AWS basics (EC2, S3)']) assert.ok(skillsOf(r).includes(s), s);
  assert.equal(skillsOf(r).length, 15);
});

test('a skill used in a bullet stays, and so does a new yes', () => {
  const r = withSkills(many('Want', 20), ['Docker', ...many('Other', 5)], { said: [[2, 'yes']], over: { message: '2 yes' } });
  assert.deepEqual([...skillsOf(r)].sort(), [...many('Want', 20), 'Docker', 'Kafka'].sort());
});

test('without scores, only the number of skills is limited', () => {
  const r = withSkills([], many('Other', 20), { scored: false });
  assert.equal(skillsOf(r).length, 15);
  assert.deepEqual(r.render.spare_skills, []);
});

test('skills under 20 may go to save the page, lowest first, but not the ones that must stay', () => {
  const r = withSkills(many('Want', 3), ['Docker', 'Low', 'Lower', 'High'], { edit: (c) => {
    c.skill_scores = [['Docker', 0], ['Low', 15], ['Lower', 5], ['High', 20]].map(([skill, relevance]) => ({ skill, relevance }));
  } });
  assert.deepEqual(r.render.spare_skills, ['Lower', 'Low']);
  assert.equal(skillsOf(r).length, 7);
});

test('the reply names at most 5 left-out skills, the highest scores first (C46)', () => {
  const others = many('Other', 20);
  const data = input({ message: 'none' });
  const reply = (checked, pdf = {}) => run('Finish', {}, { 'When Executed by Another Workflow': data, 'Check Answers': answers(data), 'Check Content': checked, 'Check PDF': { ...made, status: 'done', tries: 1, ...pdf }, 'Store CV': { id: 'x' } }, { $env: {} }).reply;
  assert.match(reply(withSkills(many('Want', 12), others)), /- 17 skills this job doesn't ask for, such as OtherQ, OtherP, OtherO, OtherN, OtherM\n/);
  const few = withSkills(many('Want', 3), many('Other', 3));
  assert.match(reply(few, { dropped_skills: ['OtherA'] }), /- 1 skill this job doesn't ask for: OtherA\n/);
  assert.doesNotMatch(reply(few), /doesn't ask for/);
});

// Questions as 41 writes them: whole sentences, with a kind, and the names a yes may add.
const q = (n, kind, names, match, question, requirement) => ({ n, kind, names, match, question, skill: names.join(', ') || requirement, requirement, requirements: [requirement], priority: 'required' });
const BROKER = q(1, 'skill', ['Kafka', 'RabbitMQ'], 'one', 'Have you worked with Kafka, RabbitMQ or a similar message broker? Which one?', 'Kafka, RabbitMQ or a similar message broker');
const CURIOUS = q(1, 'quality', [], 'all', 'Are you curious and do you learn quickly?', 'You are curious and you learn quickly');
// said: [n, answer, description, skills]. edit changes the model's CV.
function answered(questions, message, said, edit = () => {}, over = {}) {
  const data = input({ questions, message, match: { ...match, matched: [], gaps: questions.flatMap((x) => x.requirements) }, ...over });
  const read = run('Check Answers', { output: { answers: said.map(([n, answer, description = '', skills = []]) => ({ n, answer, description, skills })) } }, { 'When Executed by Another Workflow': data });
  const nodes = { 'When Executed by Another Workflow': data, 'Check Answers': read };
  const c = content(data, edit);
  const first = run('Check Content', { content: c, verdicts: null }, nodes);
  const checked = run('Check Content', { content: c, verdicts: verdictsFor(first) }, nodes);
  const end = run('Finish', {}, { ...nodes, 'Check Content': checked, 'Check PDF': { ...made, status: 'done', tries: 1 }, 'Store CV': { id: 'x' } }, { $env: {} });
  return { read, checked, end, skills: skillsOf(checked) };
}

test('a yes to a trait never becomes a skill, and is not called a gap', () => {
  const r = answered([CURIOUS], '1 yes', [[1, 'yes']], (c) => c.skills[0].items.push('curious', 'learn quickly'));
  assert.deepEqual([...r.skills].sort(), fixture('john_master').skills.flatMap((s) => s.items).sort());
  assert.deepEqual(r.end.coverage_after, 0);
  assert.match(r.end.reply, /\*\*You said yes, but your CV doesn't show it\*\*\n- You are curious and you learn quickly/);
  assert.doesNotMatch(r.end.reply, /Gaps that remain|Added to Skills/);
});

test('a trait with an example from a job gets a bullet, and then counts', () => {
  const d = 'learned Go in two weeks at Cargoline to fix the label printer';
  const r = answered([CURIOUS], `1 yes: ${d}`, [[1, 'yes', d]], (c) => c.experience[0].bullets.push({ text: 'Learned Go in two weeks to fix the label printer.', relevance: 80, sources: ['answer:1'], why: '' }));
  assert.match(texts(r.checked), /Learned Go in two weeks/);
  assert.deepEqual([r.end.gaps, r.end.coverage_after], [[], 100]);
});

test('a plain yes to a choice adds nothing, because the applicant did not say which one', () => {
  const r = answered([BROKER], '1 yes', [[1, 'yes', '', ['Kafka']]]);
  assert.doesNotMatch(r.skills.join(), /Kafka|RabbitMQ/);
  assert.match(r.end.reply, /Kafka, RabbitMQ or a similar message broker: you didn't say which one/);
  assert.equal(r.end.coverage_after, 0);
});

test('from a choice, only what the applicant names is added, also when it is a similar tool', () => {
  const one = answered([BROKER], '1 yes: rabbitmq, but not Kafka', [[1, 'yes', 'rabbitmq, but not Kafka', ['rabbitmq']]]);
  assert.ok(one.skills.includes('RabbitMQ') && !one.skills.includes('Kafka'));
  assert.deepEqual([one.end.gaps, one.end.coverage_after], [[], 100]);
  const similar = answered([BROKER], '1 yes: NATS', [[1, 'yes', 'NATS', ['NATS', 'Redis']]]);
  assert.ok(similar.skills.includes('NATS') && !/Kafka|RabbitMQ/.test(similar.skills.join()));
  const both = answered([BROKER], '1 yes, both', [[1, 'yes', 'both', ['Kafka', 'RabbitMQ']]]);
  assert.ok(both.skills.includes('Kafka') && both.skills.includes('RabbitMQ'));
});

test('a name that was not chosen can not reach the CV (C8)', () => {
  const r = answered([BROKER], '1 yes: RabbitMQ', [[1, 'yes', 'RabbitMQ', ['RabbitMQ']]], (c) => { c.skills[0].items.push('Kafka'); c.experience[0].bullets[0].text = 'Built 12 REST APIs in Python (FastAPI) with Kafka.'; });
  assert.doesNotMatch(texts(r.checked) + r.skills, /Kafka/);
});

test('a plain yes to a requirement that needs all its skills adds them all', () => {
  const both = q(1, 'skill', ['Helm', 'Istio'], 'all', 'Have you worked with Helm and Istio?', 'Helm and Istio');
  const r = answered([both], '1 yes', [[1, 'yes']]);
  assert.ok(r.skills.includes('Helm') && r.skills.includes('Istio'));
  assert.equal(r.end.coverage_after, 100);
  const part = answered([both], '1 yes: only Helm', [[1, 'yes', 'only Helm', ['Helm']]]);
  assert.ok(part.skills.includes('Helm') && !part.skills.includes('Istio'));
  assert.deepEqual(part.end.gaps, ['Helm and Istio']);
});

test('in the shared question, every tool that was not named stays a gap', () => {
  const shared = { ...q(1, 'skill', ['Grafana', 'Loki', 'Prefect'], 'each', 'Have you worked with any of these: Grafana, Loki, Prefect? Which ones?', ''), requirements: [] };
  const r = answered([shared], '1 yes: Grafana', [[1, 'yes', 'Grafana', ['Grafana']]]);
  assert.ok(r.skills.includes('Grafana'));
  assert.deepEqual(r.end.gaps, ['Loki', 'Prefect']);
});

test('willingness, interest and circumstances never change the CV', () => {
  for (const kind of ['willingness', 'interest', 'circumstance', 'language']) {
    const r = answered([q(1, kind, ['Scala'], 'all', 'Are you willing to learn Scala?', 'Willing to learn Scala')], '1 yes', [[1, 'yes', '', ['Scala']]], (c) => c.skills[0].items.push('Scala'));
    assert.doesNotMatch(r.skills.join(), /Scala/, kind);
    assert.match(r.end.reply, /You said yes, but your CV doesn't show it/, kind);
  }
});

test('a certificate goes under Certifications, but willingness to get it does not', () => {
  const plain = q(1, 'certificate', ['CKA'], 'all', 'Do you have the CKA certificate?', 'CKA certificate');
  const r = answered([plain], '1 yes', [[1, 'yes']]);
  assert.ok(r.checked.render.certifications.some((c) => /CKA/.test(c)));
  assert.doesNotMatch(r.skills.join(), /CKA/);
  assert.equal(r.end.coverage_after, 100);
  const or = { ...plain, match: 'one', question: 'Do you have the CKA certificate, or would you get it?' };
  for (const d of ['', 'I would get it', 'I plan to have the CKA next year']) {
    const w = answered([or], `1 yes: ${d}`, [[1, 'yes', d, ['CKA']]]);
    assert.doesNotMatch(w.checked.render.certifications.join(), /CKA/, d);
  }
  assert.match(answered([or], '1 yes: I passed the CKA in 2023', [[1, 'yes', 'I passed the CKA in 2023', ['CKA']]]).checked.render.certifications.join(), /CKA/);
});

test('an unclear answer repeats the whole question', () => {
  const r = answered([CURIOUS], '1 maybe', [[1, 'unclear']]);
  assert.match(r.read.reply, /1\. Are you curious and do you learn quickly\?/);
});

test('"two or more of" needs two names, and a wish to learn a tool is not the tool', () => {
  const two = { ...q(1, 'skill', ['Helm', 'Istio', 'Argo CD'], 'one', 'Have you worked with two or more of Helm, Istio and Argo CD? Which ones?', 'Two or more of: Helm, Istio, Argo CD'), need: 2 };
  assert.deepEqual(answered([two], '1 yes: Helm', [[1, 'yes', 'Helm', ['Helm']]]).end.gaps, ['Two or more of: Helm, Istio, Argo CD']);
  assert.deepEqual(answered([two], '1 yes: Helm, Istio', [[1, 'yes', 'Helm, Istio', ['Helm', 'Istio']]]).end.gaps, []);
  const go = q(1, 'skill', ['Go'], 'one', 'Have you worked with Go, or are you willing to pick it up? Which one?', 'Go, or the willingness to pick it up');
  assert.doesNotMatch(answered([go], '1 yes: I am willing to pick up Go', [[1, 'yes', 'I am willing to pick up Go', ['Go']]]).skills.join(), /Go\b/);
  assert.ok(answered([go], '1 yes: used Go for two years', [[1, 'yes', 'used Go for two years', ['Go']]]).skills.includes('Go'));
});

test('an employer is never read as a similar tool', () => {
  const data = input({ questions: [BROKER], message: '1 yes: at Cargoline' });
  const r = run('Check Answers', { output: { answers: [{ n: 1, answer: 'yes', description: 'at Cargoline', skills: [], other: ['Cargoline'] }] } }, { 'When Executed by Another Workflow': data });
  assert.deepEqual(r.answers[0].names, []);
});

test('a gap that the CV proves, or whose missing parts got a yes, is no longer a gap (C13)', () => {
  const linux = 'At home on Linux and runs servers';
  const both = 'Kafka and curiosity';
  assert.deepEqual(finish(['Experience with Kafka', linux], { checked: [{ requirement: linux, missing: [] }] }).gaps, []);
  const ask = (text) => [{ n: 1, skill: 'Kafka', names: ['Kafka'], kind: 'skill', match: 'all', requirement: text, requirements: [text], priority: 'required' }];
  const done = finish([both], { questions: ask('Kafka'), checked: [{ requirement: both, missing: ['Kafka'] }] });
  assert.deepEqual([done.gaps, done.coverage_after], [[], 100]);
  const half = finish([both], { questions: ask('Kafka'), checked: [{ requirement: both, missing: ['Kafka', 'Curiosity'] }], not_asked: ['Curiosity'] });
  assert.deepEqual([half.gaps, half.coverage_after], [['Curiosity'], 0]);
});
