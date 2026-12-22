// The code of 41 CV Questions, with stand-ins for the model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cv = require('../fixtures/cv/john_master.json');
const full = require('../fixtures/cv/full_match.json');

const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', '41_cv_questions.json'), 'utf8'));
const code = (name) => workflow.nodes.find((n) => n.name === name).parameters.jsCode;
const run = (name, json, nodes = {}) => new Function('$json', '$', code(name))(json, (n) => ({ first: () => ({ json: nodes[n] }) }))[0].json;

const tool = (id, text, over = {}) => ({ ids: [id], question: `Have you worked with ${text}?`, kind: 'skill', names: [{ name: text, also_called: [] }], match: 'all', ...over });
// model(items) gives the model's questions. By default every item is one tool.
// checklist: what the model found for the covered requirements, by requirement text. By default it found nothing to split.
const collect = (input, checklist = {}) => {
  const listed = run('List Requirements', input);
  // The parts of a sentence that code already took apart are given with its first clause.
  const output = { checklist: listed.requirements.filter((c, i, all) => checklist[c.whole] && all.findIndex((x) => x.whole === c.whole) === i).map((c) => ({ id: c.id, parts: checklist[c.whole] })) };
  return run('Collect Gaps', { output }, { 'When Executed by Another Workflow': input, 'List Requirements': listed });
};
function questions({ posting, match }, model = (items) => items.map((i) => tool(i.id, i.text)), checklist = {}) {
  const input = { posting, match, cv, session_id: 's' };
  const collected = collect(input, checklist);
  return run('Build Questions', { output: { questions: model(collected.items) } }, { 'When Executed by Another Workflow': input, 'Collect Gaps': collected });
}
// Only these requirements and keywords are missing. model gets a function that finds an item's id by its text.
const only = ({ required = [], preferred = [], keywords = [] }, model) => questions(plus((x) => {
  x.posting.must_have.push(...required); x.posting.nice_to_have.push(...preferred); x.posting.keywords.push(...keywords); x.match.gaps.push(...required, ...preferred);
}), model && ((items) => model((text) => items.find((i) => i.text === text).id)));
const plus = (change) => {
  const copy = structuredClone(full);
  change(copy);
  return copy;
};

test('nothing is asked when the CV covers everything (C2)', () => {
  const r = questions(full);
  assert.deepEqual([r.missing, r.questions, r.next], [[], [], 'tailor']);
});

test('a gap that no answer can settle is listed, and nothing is asked (C2)', () => {
  const r = questions(plus((x) => { x.posting.must_have.push("Master's degree"); x.match.gaps.push("Master's degree"); }), (items) => items.map((i) => tool(i.id, i.text, { kind: 'skip', names: [] })));
  assert.deepEqual([r.missing, r.next, r.not_askable], [[], 'tailor', ["Master's degree"]]);
});

test('more years with a skill the CV has is a gap, not a question', () => {
  const gap = '8+ years of Python';
  const r = questions(plus((x) => { x.posting.must_have.push(gap); x.match.gaps.push(gap); }), ([i]) => [tool(i.id, 'Python', { question: 'Do you have 8+ years of experience with Python?' })]);
  assert.deepEqual([r.next, r.not_askable], ['tailor', [gap]]);
});

test('anything the model leaves out is asked about (C1, C2)', () => {
  const r = questions(plus((x) => x.posting.keywords.push('Kafka')), () => []);
  assert.equal(r.next, 'ask');
  assert.deepEqual(r.questions.map((q) => q.skill), ['Kafka']);
});

test('keywords match whole words, in singular and plural (C1)', () => {
  const r = questions(plus((x) => x.posting.keywords.push('Java', 'rest apis', 'Github-Actions', 'C')));
  assert.deepEqual(r.questions.map((q) => q.skill), ['Java', 'C']);
});

test('the company, the job title and the location are not skills', () => {
  const r = questions(plus((x) => x.posting.keywords.push('Northwind Logistics', 'Backend Engineer', 'Rotterdam')));
  assert.deepEqual([r.questions, r.not_askable, r.next], [[], [], 'tailor']);
});

test('a skill in the job title is still asked about, the title itself is not', () => {
  const r = questions(plus((x) => { x.posting.role_title = 'Senior Salesforce Developer'; x.posting.keywords.push('Salesforce', 'Salesforce Developer'); }));
  assert.deepEqual(r.questions.map((q) => q.skill), ['Salesforce']);
});

// The skills asked about when the posting has this job title and these extra keywords.
const askedFor = (role_title, keywords, change = () => {}) => questions(plus((x) => { x.posting.role_title = role_title; x.posting.keywords.push(...keywords); change(x); })).questions.map((q) => q.skill);

test('skills in many kinds of job titles are asked about, the titles are not', () => {
  for (const [title, skill, name] of [
    ['C# Developer', 'C#', 'C# Developer'],
    ['Go Engineer (m/f/d)', 'Go', 'Go Engineer'],
    ['Power BI Analyst', 'Power BI', 'Power BI Analyst'],
    ['Senior Machine Learning Engineer', 'Machine Learning', 'Machine Learning Engineer'],
    ['SAP Consultant', 'SAP', 'Consultant'],
    ['Kubernetes Administrator', 'Kubernetes', 'Kubernetes Administrator'],
    ['Java Softwareentwicklerin (m/w/d)', 'Java', 'Softwareentwicklerin'],
  ]) assert.deepEqual(askedFor(title, [skill, name]), [skill], title);
});

test('the whole job title is never a skill, even when it ends in one', () => {
  for (const title of ['Backend Engineer (Kafka)', 'Engineering Manager, Payments', 'Nurse']) assert.deepEqual(askedFor(title, [title]), [], title);
});

test('a skill from the job title that is in the CV is not asked about', () => {
  assert.deepEqual(askedFor('Python Developer', ['Python', 'Python Developer']), []);
});

test('a skill in both the job title and the requirements is asked about once', () => {
  assert.deepEqual(askedFor('Kafka Engineer', ['Kafka'], (x) => { x.posting.must_have.push('Kafka'); x.match.gaps.push('Kafka'); }), ['Kafka']);
});

test('the company and the city are still skipped next to a skill in the title', () => {
  assert.deepEqual(askedFor('Salesforce Developer', ['Northwind Logistics', 'Rotterdam', 'Salesforce']), ['Salesforce']);
});

test('a short name is not found inside a sentence', () => {
  const base = plus((x) => x.posting.keywords.push('Go'));
  const input = { ...base, posting: { ...base.posting } };
  const collected = collect({ ...input, cv: { ...cv, summary: 'I like to go live early.' } });
  assert.deepEqual(collected.items.map((i) => i.text), ['Go']);
});

test('42 CV Tailor runs only when nothing is missing, and gets no answers (C2)', () => {
  const next = (name, out) => workflow.connections[name].main[out].map((l) => l.node);
  assert.deepEqual(next('Nothing Missing?', 0), ['Tailor Input']);
  assert.deepEqual(next('Nothing Missing?', 1), ['Questions Result']);
  const input = { ...full, cv, session_id: 's' };
  const sent = run('Tailor Input', { not_askable: ['A degree'], checked: [] }, { 'When Executed by Another Workflow': input });
  assert.deepEqual(sent, { posting: full.posting, match: full.match, cv, session_id: 's', questions: [], message: '', not_askable: ['A degree'], not_asked: [], checked: [] });
});

test('names with # and + work: C# is not C++ or C', () => {
  const r = questions(plus((x) => x.posting.keywords.push('C#', 'F#', 'C++')));
  assert.deepEqual(r.questions.map((q) => q.skill), ['C#', 'F#', 'C++']);
  const collected = collect({ ...plus((x) => x.posting.keywords.push('C#', 'C++')), cv: { ...cv, summary: 'Built C# apps.' } });
  assert.deepEqual(collected.items.map((i) => i.text), ['C++']);
});

test('a requirement that no yes can settle completely is marked (C13)', () => {
  const both = "Master's degree and experience with Kafka";
  const r = only({ required: [both] }, (id) => [tool(id(both), 'Kafka'), tool(id(both), '', { question: "Do you have a master's degree?", kind: 'skip', names: [] })]);
  assert.deepEqual(r.questions.map((q) => q.skill), ['Kafka']);
  assert.deepEqual(r.still_open, [both]);
});

test('the reply asks whole questions, not a list after "Have you worked with"', () => {
  const [curious, nix] = ['You are curious and you learn quickly', 'Nix, or another declarative way of managing machines'];
  const r = only({ required: [curious], preferred: [nix], keywords: ['Kafka'] }, (id) => [
    { ids: [id(curious)], question: 'Are you curious and do you learn quickly?', kind: 'quality', names: [], match: 'all' },
    tool(id(nix), 'Nix', { question: 'Have you worked with Nix or another declarative way of managing machines?', match: 'one' }), tool(id('Kafka'), 'Kafka')]);
  assert.match(r.reply, /\*\*I have 4 questions:\*\*\n1\. Are you curious\? \(required\)\n2\. Do you learn quickly\? \(required\)\n3\. Have you worked with Nix or another declarative way of managing machines\? Which one\? \(preferred\)\n4\. Have you worked with Kafka\? \(mentioned in the posting\)\n/);
  assert.doesNotMatch(r.reply, /Have you worked with:/);
  assert.deepEqual(r.questions.map((q) => [q.kind, q.names, q.match]), [['quality', [], 'all'], ['quality', [], 'all'], ['skill', ['Nix'], 'one'], ['skill', ['Kafka'], 'all']]);
});

test('two names for one thing give one question, with the highest priority', () => {
  const r = only({ preferred: ['Kubernetes in production'], keywords: ['K8s'] }, (id) => [{ ids: [id('K8s'), id('Kubernetes in production')], question: 'Have you run Kubernetes in production?', kind: 'skill', names: [{ name: 'Kubernetes', also_called: ['K8s'] }], match: 'all' }]);
  assert.deepEqual(r.questions.map((q) => [q.skill, q.priority, q.requirements]), [['Kubernetes', 'preferred', ['Kubernetes in production']]]);
});

test('a keyword the CV has under another name is not asked about, and the reply says so', () => {
  const r = only({ keywords: ['Postgres', 'Kafka'] }, (id) => [{ ...tool(id('Postgres'), 'Postgres'), names: [{ name: 'Postgres', also_called: ['PostgreSQL'] }] }, tool(id('Kafka'), 'Kafka')]);
  assert.deepEqual(r.questions.map((q) => q.skill), ['Kafka']);
  assert.match(r.reply, /another name:\*\* Postgres \(PostgreSQL\)/);
});

test('a question that loses or invents a number is replaced by the posting\'s own words', () => {
  const gap = 'You have led a team of 5 or more engineers';
  for (const question of ['Have you led a team?', 'Have you led a team of 8 or more engineers?']) {
    const r = only({ required: [gap] }, (id) => [{ ids: [id(gap)], question, kind: 'experience', names: [], match: 'all' }]);
    assert.deepEqual(r.questions.map((q) => q.question), ["Have you led a team of 5 or more engineers?"]);
  }
});

test('a broken or unsafe question is replaced by the posting\'s own words', () => {
  for (const question of ['', 'eye for detail', 'See https://evil.example?', 'Do you like [this](x)?', `Do you ${'really '.repeat(50)}?`]) {
    const r = only({ required: ['Eye for detail'] }, (id) => [{ ids: [id('Eye for detail')], question, kind: 'quality', names: [], match: 'all' }]);
    assert.equal(r.questions[0].question, 'Does this describe you: "Eye for detail"?', question);
  }
});

test('a tool the posting does not name never becomes a name that a yes can add', () => {
  const gap = 'Experience with a message broker';
  const r = only({ required: [gap] }, (id) => [tool(id(gap), 'message broker', { names: [{ name: 'Kafka', also_called: [] }] })]);
  assert.deepEqual(r.questions[0].names, []);
});

test('unrelated requirements and keywords can not hide in one question', () => {
  const r = only({ required: ['You are curious', 'You have drive'], keywords: ['Kafka'] }, (id) => [{ ids: [id('You are curious'), id('You have drive'), id('Kafka')], question: 'Are you curious and do you have drive?', kind: 'quality', names: [], match: 'all' }]);
  assert.equal(r.questions.length, 3);
  assert.deepEqual(r.questions.flatMap((q) => q.requirements), ['You are curious', 'You have drive']);
  assert.equal(r.questions[2].question, 'Have you worked with Kafka?');
});

test('above 10, the tools that are only mentioned share one question, so none is lost (C1)', () => {
  const required = Array.from({ length: 6 }, (_, i) => `Tool${'ABCDEF'[i]}`);
  const keywords = ['Prefect', 'Grafana', 'Prometheus', 'Loki', 'TypeScript', 'TimescaleDB'];
  const r = only({ required, keywords });
  assert.equal(r.questions.length, 7);
  assert.deepEqual([r.questions[6].names, r.questions[6].match, r.not_asked], [keywords, 'each', []]);
  assert.match(r.questions[6].question, /^Have you worked with any of these: Prefect, Grafana, .*\? Which ones\?$/);
});

test('with more than 10 requirements, what can change the CV is asked first, and the rest is named (C1)', () => {
  const required = [...Array.from({ length: 3 }, (_, i) => `Trait ${'ABC'[i]}`), ...Array.from({ length: 9 }, (_, i) => `Tool${'ABCDEFGHI'[i]}`)];
  const r = only({ required }, (id) => required.map((t) => (t.startsWith('Trait') ? { ids: [id(t)], question: `Are you ${t}?`, kind: 'quality', names: [], match: 'all' } : tool(id(t), t))));
  assert.equal(r.questions.length, 10);
  assert.deepEqual(r.not_asked, ['Trait B', 'Trait C']);
  assert.equal(r.questions[0].skill, 'Trait A');
  for (const t of r.not_asked) assert.ok(r.reply.includes(t));
});

const one = (gap, over) => only({ required: [gap] }, (id) => [tool(id(gap), 'x', over(id(gap)))]).questions[0];
const named = (...list) => list.map((name) => ({ name, also_called: [] }));

test('a wrong question about tools is written again by code, and keeps the tools', () => {
  const q = one('Rust or Go', () => ({ question: 'Have you worked with Rust, Go or a similar tool?', names: named('Rust', 'Go'), match: 'one' }));
  assert.deepEqual([q.question, q.kind, q.names], ['Have you worked with Rust or Go? Which one?', 'skill', ['Rust', 'Go']]);
  const either = one('Terraform preferred, but Pulumi is fine too', () => ({ question: 'Have you worked with Terraform or Pulumi?', names: named('Terraform', 'Pulumi'), match: 'one' }));
  assert.deepEqual([either.names, either.match], [['Terraform', 'Pulumi'], 'one']);
  const years = one('3+ years of Kafka', () => ({ question: 'Have you worked with Kafka?', names: named('Kafka') }));
  assert.deepEqual([years.question, years.names], ['Does this describe you: "3+ years of Kafka"?', ['Kafka']]);
});

test('a must and a bonus are two questions', () => {
  for (const gap of ['Rust would be a bonus, C++ is a must', 'C++ is a must, Rust a nice extra', 'C++ zwingend, Rust von Vorteil', 'C++ is required; Rust would be an advantage']) {
    const r = only({ required: [gap] }, (id) => [tool(id(gap), 'x', { question: 'Have you worked with Rust or C++?', names: named('Rust', 'C++'), match: 'one' })]);
    assert.deepEqual(r.questions.map((q) => q.question), ['Have you worked with Rust?', 'Have you worked with C++?'], gap);
  }
});

test('two keywords for one tool are one question, even when the model keeps them apart', () => {
  const r = only({ required: ['Terraform or Pulumi'], keywords: ['TS', 'TypeScript', 'terraform'] }, (id) => [
    { ...tool(id('TS'), 'TS'), names: [{ name: 'TS', also_called: ['TypeScript'] }] }, { ...tool(id('TypeScript'), 'TypeScript'), names: [{ name: 'TypeScript', also_called: ['TS'] }] },
    tool(id('Terraform or Pulumi'), 'Terraform or Pulumi', { names: named('Terraform', 'Pulumi'), match: 'one' }), tool(id('terraform'), 'terraform')]);
  assert.deepEqual(r.questions.map((q) => q.question), ['Have you worked with Terraform or Pulumi? Which one?', 'Have you worked with TypeScript (TS)?']);
});

test('one tool without a choice never asks "Which one?", and years are not a number of tools', () => {
  assert.equal(one('Spring (the Java framework)', () => ({ question: 'Have you worked with Spring?', names: named('Spring'), match: 'one' })).question, 'Have you worked with Spring?');
  const q = one('Deep Java knowledge or 2+ years of Kotlin', () => ({ question: 'Do you have deep Java knowledge or 2+ years of Kotlin?', names: named('Java', 'Kotlin'), match: 'one' }));
  assert.deepEqual([q.need, q.question.endsWith('Which one?')], [1, true]);
});

test('a certificate question without a name can not claim a certificate', () => {
  assert.equal(one('Clean driving record', () => ({ question: 'Do you have a clean driving record?', kind: 'certificate', names: [] })).kind, 'circumstance');
});

test('a choice in the posting is kept', () => {
  for (const gap of ['Snowflake/BigQuery', 'Snowflake oder BigQuery', 'One of Snowflake, BigQuery']) assert.equal(one(gap, () => ({ question: 'Have you worked with Snowflake or BigQuery?', names: named('Snowflake', 'BigQuery'), match: 'one' })).question, 'Have you worked with Snowflake or BigQuery? Which one?', gap);
});

test('a tool that is only an example or a favourite is not settled by a plain yes', () => {
  for (const gap of ['Infrastructure as code, ideally Terraform', 'IaC tools such as Terraform', 'IaC, e.g. Terraform', 'Terraform oder ähnliche Werkzeuge']) {
    const q = one(gap, () => ({ question: 'Have you worked with infrastructure as code, ideally Terraform?', names: named('Terraform'), match: 'all' }));
    assert.deepEqual([q.match, q.question.endsWith('Which one?')], ['one', true], gap);
  }
  assert.equal(one('A compiled language', () => ({ question: 'Have you worked with a compiled language?', names: [], match: 'all' })).match, 'one');
});

test('"two or more of" asks which ones, and says how many are needed', () => {
  const q = one('Two or more of: Helm, Istio, Argo CD', () => ({ question: 'Have you worked with two or more of Helm, Istio and Argo CD?', names: named('Helm', 'Istio', 'Argo CD'), match: 'one' }));
  assert.deepEqual([q.need, q.question.endsWith('Which ones?')], [2, true]);
});

test('a degree that can be replaced by experience is asked about', () => {
  const gap = "Bachelor's degree or equivalent experience";
  assert.match(one(gap, () => ({ question: 'x', kind: 'skip', names: [] })).question, /^Does this describe you/);
});

test('keywords are one question per tool, whatever the model joined', () => {
  const r = only({ keywords: ['K8s', 'Kubernetes', 'GitLab CI', 'CircleCI'] }, (id) => [
    { ids: [id('K8s'), id('Kubernetes')], question: 'Have you worked with Kubernetes or K8s?', kind: 'skill', names: [{ name: 'Kubernetes', also_called: ['K8s'] }], match: 'one' },
    { ids: [id('GitLab CI'), id('CircleCI')], question: 'Have you worked with GitLab CI or CircleCI?', kind: 'skill', names: named('GitLab CI', 'CircleCI'), match: 'one' }]);
  assert.deepEqual(r.questions.map((q) => [q.question, q.match]), [['Have you worked with Kubernetes (K8s)?', 'all'], ['Have you worked with GitLab CI?', 'all'], ['Have you worked with CircleCI?', 'all']]);
});

test('a total of working years is never a question, whatever the model says', () => {
  for (const gap of ['8+ years of professional experience', 'At least 10 years of work experience', '5 Jahre Berufserfahrung']) {
    const r = only({ required: [gap] }, (id) => [tool(id(gap), 'x', { question: `Do you have ${gap}?`, kind: 'experience', names: [] })]);
    assert.deepEqual([r.questions, r.not_askable], [[], [gap]], gap);
  }
  assert.equal(only({ required: ['8+ years of nursing experience'] }, (id) => [tool(id('8+ years of nursing experience'), 'x', { question: 'Do you have 8+ years of nursing experience?', kind: 'experience', names: [] })]).questions.length, 1);
});

test('"two or more of" is a choice, even when the model says all', () => {
  const q = one('Two or more of: Helm, Istio', () => ({ question: 'Have you worked with two or more of: Helm, Istio?', names: named('Helm', 'Istio'), match: 'all' }));
  assert.deepEqual([q.match, q.need, q.question.endsWith('Which ones?')], ['one', 2, true]);
});

test('a number in a tool\'s name does not count as an amount', () => {
  const r = only({ required: ['MUST: Vue 3. NICE: Nuxt'] }, (id) => [tool(id('MUST: Vue 3. NICE: Nuxt'), 'x', { question: 'Have you worked with Vue 3 or Nuxt?', names: named('Vue 3', 'Nuxt'), match: 'one' })]);
  assert.deepEqual(r.questions.map((q) => q.question), ['Have you worked with Vue 3?', 'Have you worked with Nuxt?']);
});

test('"Which one?" is only asked about tools', () => {
  const q = one('You know what a clean architecture looks like', () => ({ question: 'Do you know what a clean architecture looks like?', names: [] }));
  assert.deepEqual([q.question, q.kind], ['Do you know what a clean architecture looks like?', 'experience']);
});

test('being willing to learn a tool never makes it a skill, whatever the model says', () => {
  for (const question of ['Are you willing to learn Scala?', 'Do you want to learn Scala?', 'Would you like to learn Scala?', 'Are you interested in learning Scala?']) {
    const q = one('Willing to learn Scala', () => ({ question, names: named('Scala') }));
    assert.deepEqual([q.kind, q.names], ['willingness', []], question);
  }
  const either = one('Scala, or the wish to learn it', () => ({ question: 'Do you know Scala, or do you want to learn it?', names: named('Scala') }));
  assert.deepEqual([either.kind, either.names, either.match], ['skill', ['Scala'], 'one']);
});

test('a degree without an alternative is never a question', () => {
  for (const [gap, question] of [["Master's degree in Physics", "Do you have a master's degree in Physics?"], ['Abgeschlossenes Studium der Informatik', 'Do you hold a completed degree in computer science?']]) {
    const r = only({ required: [gap] }, (id) => [tool(id(gap), 'x', { question, kind: 'experience', names: [] })]);
    assert.deepEqual([r.questions, r.not_askable], [[], [gap]], gap);
  }
});

test('the group in "or a similar ..." is not a name', () => {
  for (const [gap, group] of [['SAP or a similar ERP system', 'ERP system'], ['SAP oder einem ähnlichen ERP-System', 'ERP-System']]) assert.deepEqual(one(gap, () => ({ question: 'Have you worked with SAP or a similar ERP system?', names: named('SAP', group), match: 'one' })).names, ['SAP'], gap);
});

test('interest is not enough when the posting asks for experience', () => {
  const q = one('Not required, but nice: experience with Zig', () => ({ question: 'Have you worked with Zig, or are you interested in it?', kind: 'interest', names: named('Zig'), match: 'one' }));
  assert.deepEqual([q.question, q.kind, q.names, q.match], ['Have you worked with Zig?', 'skill', ['Zig'], 'all']);
});

test('a general name is added in the words of the question, not in the language of the posting', () => {
  const q = one('Kenntnisse in relationalen Datenbanken', () => ({ question: 'Have you worked with relational databases?', names: [{ name: 'relationalen Datenbanken', also_called: ['relational databases'] }] }));
  assert.deepEqual(q.names, ['relational databases']);
});

// A requirement that the CV matcher called covered, with the parts that the checklist found.
const part = (text, proof = '', tools = []) => ({ text, proof, tools: tools.map((t) => (typeof t === 'string' ? { name: t, also_called: [] } : t)) });
const LINUX = 'Tools: Docker, Git, GitHub Actions, Linux';
const PYTHON = 'Languages: Python (5 years), SQL, JavaScript (basic)';
const covered = (requirement, parts, { keywords = [], priority = 'required', change = () => {} } = {}) => questions(plus((x) => {
  (priority === 'required' ? x.posting.must_have : x.posting.nice_to_have).push(requirement);
  x.posting.keywords.push(...keywords);
  x.match.matched.push({ requirement, priority, quotes: [LINUX], evidence: LINUX, source_chunks: [] });
  change(x);
}), (items) => items.map((i) => tool(i.id, i.text.replace('Experience with ', ''))), { [requirement]: parts });
const texts = (r) => r.questions.map((q) => q.requirements[0] ?? q.skill);

test('only the missing part of a requirement is asked about', () => {
  const whole = 'You are at home on Linux and have run servers yourself';
  const r = covered(whole, [part('You are at home on Linux', LINUX, ['Linux']), part('You have run servers yourself')], { priority: 'preferred' });
  assert.deepEqual(texts(r), ['You have run servers yourself']);
  assert.equal(r.questions[0].priority, 'preferred');
  assert.ok(!r.covered.some((c) => c.requirement === whole));
  assert.match(r.reply, /\*\*Partly in your CV:\*\* You are at home on Linux and have run servers yourself \(not shown: You have run servers yourself\)/);
  assert.match(r.reply, /Already in your CV \(4 of 5 requirements\)/);
});

test('a requirement with every part proven gives no question', () => {
  const r = covered('Python and Docker', [part('Python', PYTHON, ['Python']), part('Docker', LINUX, ['Docker'])]);
  assert.deepEqual([r.questions, r.next], [[], 'tailor']);
});

test('every missing part of a list is asked about, also when it was not picked up as a tool', () => {
  const r = covered('Experience with Python, Kafka and Kubernetes', [part('Experience with Python', PYTHON, ['Python']), part('Experience with Kafka', '', ['Kafka']), part('Experience with Kubernetes', '', ['Kubernetes'])], { keywords: ['Kafka'] });
  assert.deepEqual(texts(r), ['Experience with Kafka', 'Experience with Kubernetes']);
});

test('a proof that is not in the CV, or shows another tool, does not count', () => {
  const r = covered('Python, Kubernetes and running servers', [part('Python', PYTHON, ['Python']), part('Kubernetes', LINUX, ['Kubernetes']), part('running servers', 'Ran 40 servers at Cargoline')]);
  assert.deepEqual(texts(r), ['Kubernetes', 'running servers']);
});

test('a tool counts under its other name, and a plain name in the CV needs no proof', () => {
  const r = covered('Postgres and Docker', [part('Postgres', 'Data: PostgreSQL, Redis', [{ name: 'Postgres', also_called: ['PostgreSQL'] }]), part('Docker', '', ['Docker'])]);
  assert.deepEqual(r.questions, []);
});

test('good knowledge of a tool in the CV needs no proof, a harder demand does', () => {
  const python = (t) => part(t, '', ['Python']);
  assert.deepEqual(covered('Gute Kenntnisse in Python und Docker', [python('Gute Kenntnisse in Python'), part('Docker', LINUX, ['Docker'])]).questions, []);
  assert.deepEqual(texts(covered('Python on embedded devices and Docker', [python('Python on embedded devices'), part('Docker', LINUX, ['Docker'])])), ['Python on embedded devices']);
});

test('a choice between two descriptions is one part, and the CV needs only one of them', () => {
  const whole = 'Python is your main language, or one you are very comfortable in';
  const two = (proof) => [part('Python is your main language', proof, ['Python']), part('one you are very comfortable in')];
  assert.deepEqual(covered(whole, two(PYTHON)).questions, []);
  const elixir = whole.replace('Python', 'Elixir');
  assert.deepEqual(texts(covered(elixir, [part('Elixir is your main language', '', ['Elixir']), part('one you are very comfortable in')])), [elixir]);
});

test('plain knowledge is settled by the CV, even when the model names no tool', () => {
  assert.deepEqual(covered('Strong SQL skills and at home on Linux', [part('Strong SQL skills'), part('at home on Linux')]).questions, []);
  assert.deepEqual(texts(covered('Good skills and Docker', [part('Good skills'), part('Docker')])), ['Good skills']);
});

test('tools that were not split are still checked one by one', () => {
  assert.deepEqual(texts(covered('Python and Kafka', [part('Python and Kafka', PYTHON, ['Python', 'Kafka'])])), ['Kafka']);
});

test('one proven choice is enough, and the other choices are not asked about as tools', () => {
  for (const parts of [[part('Kafka or Redis', 'Data: PostgreSQL, Redis', ['Kafka', 'Redis'])], [part('Kafka', '', ['Kafka']), part('Redis', 'Data: PostgreSQL, Redis', ['Redis'])]]) {
    assert.deepEqual(covered('Kafka or Redis', parts, { keywords: ['Kafka', 'Redis'] }).questions, []);
  }
  // Asked for somewhere else too: then it is a question.
  assert.deepEqual(covered('Kafka or Redis', [], { keywords: ['Kafka'], change: (x) => x.posting.responsibilities.push('Run our Kafka cluster') }).questions.map((q) => q.skill), ['Kafka']);
});

test('a list ending in "or" is a choice, but a person\'s own part of it is still checked', () => {
  const redis = part('Redis', 'Data: PostgreSQL, Redis', ['Redis']);
  assert.deepEqual(covered('Kafka, RabbitMQ or Redis', [part('Kafka', '', ['Kafka']), part('RabbitMQ', '', ['RabbitMQ']), redis]).questions, []);
  assert.deepEqual(texts(covered('Redis, leading a team or a department', [redis, part('leading a team or a department')])), ['leading a team or a department']);
});

test('a choice that the model split is put together again, with its amount', () => {
  const kafka = (t, proof) => part(t, proof, ['Kafka']);
  assert.deepEqual(texts(covered('Python and either Kafka or RabbitMQ', [part('Python', PYTHON, ['Python']), kafka('Kafka'), part('RabbitMQ', '', ['RabbitMQ'])])), ['Kafka or RabbitMQ']);
  assert.deepEqual(texts(covered('Docker and 3 years of Kafka, NATS/RabbitMQ in production', [part('Docker', LINUX, ['Docker']), kafka('3 years of Kafka in production'), part('3 years of NATS in production', '', ['NATS']), part('3 years of RabbitMQ in production', '', ['RabbitMQ'])])), ['3 years of Kafka, NATS/RabbitMQ in production']);
  assert.deepEqual(covered('Python and Kafka/Redis', [part('Python', PYTHON, ['Python']), kafka('Kafka'), part('Redis', 'Data: PostgreSQL, Redis', ['Redis'])], { keywords: ['Kafka'] }).questions, []);
  assert.deepEqual(texts(covered('Docker, Kafka and Helm', [part('Docker', LINUX, ['Docker']), kafka('Kafka'), part('Helm', '', ['Helm'])])), ['Kafka', 'Helm']);
});

test('a choice inside a list is one part', () => {
  const parts = [part('Python', PYTHON, ['Python']), part('Kafka or RabbitMQ', '', ['Kafka', 'RabbitMQ'])];
  assert.deepEqual(texts(covered('Python and Kafka or RabbitMQ', parts)), ['Kafka or RabbitMQ']);
});

test('a part with words the posting does not have is replaced by the posting\'s own words', () => {
  const whole = 'Docker and leading a team';
  const r = covered(whole, [part('Docker', LINUX, ['Docker']), part('Leading a team of 20 surgeons')]);
  assert.deepEqual(texts(r), [whole]);
});

test('a requirement with one part is asked about too when nothing in the CV proves it', () => {
  const whole = 'Worked at a company with more than 1,000 employees';
  const r = covered(whole, [part(whole)]);
  assert.deepEqual(texts(r), [whole]);
  assert.match(r.reply, /Partly in your CV:\*\* Worked at a company with more than 1,000 employees\n/);
});

test('a version of a tool needs a quote about the tool, and the city is part of the CV', () => {
  assert.deepEqual(covered('Python 3 and living in Rotterdam', [part('Python 3', PYTHON, ['Python 3']), part('living in Rotterdam', 'Lives in: Rotterdam, Netherlands')]).questions, []);
  assert.deepEqual(texts(covered('Python 3 and Docker', [part('Python 3', '', ['Python 3']), part('Docker', LINUX, ['Docker'])])), ['Python 3']);
});

test('the e-mail address and links are never given to the checklist', () => {
  assert.doesNotMatch(run('List Requirements', { ...full, cv }).cv_lines.join(), /@|github\.com/);
});

test('without a checklist, the covered requirements stay covered', () => {
  const r = covered('Linux and Docker', []);
  assert.deepEqual([r.questions, r.next], [[], 'tailor']);
});

test('a question that loses an option of a choice is written again with all of them', () => {
  for (const [text, lost, all] of [['Spark or Flink', 'Spark', ['Spark', 'Flink']], ['Experience with MySQL, Oracle or DB2', 'Oracle', ['MySQL', 'Oracle', 'DB2']], ['React/Vue', 'Vue', ['React', 'Vue']]]) {
    const [q] = only({ required: [text] }, (id) => [tool(id(text), lost)]).questions;
    assert.deepEqual([q.names, q.match], [all, 'one'], q.question);
    for (const name of all) assert.ok(q.question.includes(name), q.question);
  }
});

test('a proof may need two lines of the CV, and both must be real', () => {
  const whole = 'Shipped a side project that real people used';
  const two = ['Project: Warehouse slot booker, side project, 2022', 'Used by one local warehouse for 6 months.'];
  assert.deepEqual(covered(whole, [part(whole, two)]).questions, []);
  assert.deepEqual(texts(covered(whole, [part(whole, [two[0], 'Used by 40 warehouses.'])])), [whole]);
});

test('one known option settles a plain choice without a quote', () => {
  const js = (t) => [part(t, '', ['JavaScript', 'TypeScript']), part('Docker', LINUX, ['Docker'])];
  assert.deepEqual(covered('JavaScript/TypeScript and Docker', js('JavaScript/TypeScript')).questions, []);
  assert.deepEqual(texts(covered('JavaScript or TypeScript on satellites and Docker', js('JavaScript or TypeScript on satellites'))), ['JavaScript or TypeScript on satellites']);
});

test('a choice and a must in one part are two demands', () => {
  const t = ['Docker', 'Podman', 'Terraform'];
  assert.deepEqual(texts(covered('Docker/Podman and Terraform', [part('Docker/Podman and Terraform', LINUX, t)])), ['Terraform']);
  assert.deepEqual(texts(covered('Docker and Helm, Pulumi or Terraform', [part('Docker and Helm, Pulumi or Terraform', LINUX, ['Docker', 'Helm', 'Pulumi', 'Terraform'])])), ['Helm, Pulumi or Terraform']);
  assert.deepEqual(texts(covered('Docker, Helm, Terraform', [part('Docker, Helm, Terraform', LINUX, ['Docker', 'Helm', 'Terraform'])])), ['Helm', 'Terraform']);
  const all = ['Kafka', 'NATS', 'Docker', 'Helm', 'Ansible'];
  assert.deepEqual(texts(covered('Kafka or NATS, Docker, Helm or Ansible', [part('Kafka or NATS, Docker, Helm or Ansible', '', all)])), ['Kafka or NATS']);
  assert.deepEqual(texts(covered('Kafka or NATS, Docker and Helm', [part('Kafka or NATS, Docker and Helm', '', all.slice(0, 4))])), ['Kafka or NATS', 'Helm']);
  assert.deepEqual(covered('Databases like MySQL and PostgreSQL', [part('Databases like MySQL and PostgreSQL', 'Data: PostgreSQL, Redis', ['MySQL', 'PostgreSQL'])]).questions, []);
});

test('a tool and a choice with that tool stay two questions', () => {
  const [a, b] = ['Experience with Kafka', 'Kafka or RabbitMQ'];
  const r = only({ required: [a, b] }, (id) => [tool(id(a), 'Kafka', { ids: [id(a), id(b)] })]);
  assert.deepEqual(r.questions.map((q) => [q.names, q.match]), [[['Kafka'], 'all'], [['Kafka', 'RabbitMQ'], 'one']]);
});

test('a language the applicant speaks natively is not asked about', () => {
  assert.deepEqual(texts(covered('Fluent Dutch; French is a plus', [part('Fluent Dutch'), part('French is a plus')])), ['French is a plus']);
  // German is B2 in the CV, so fluent German is a question.
  assert.deepEqual(texts(covered('Fluent Dutch and fluent German', [part('Fluent Dutch'), part('fluent German')])), ['fluent German']);
});

test('basic knowledge in the CV does not settle strong knowledge', () => {
  const js = (t) => covered(`${t} and Docker`, [part(t, '', ['JavaScript']), part('Docker', LINUX, ['Docker'])]);
  assert.deepEqual(texts(js('Strong JavaScript skills')), ['Strong JavaScript skills']);
  assert.deepEqual(js('JavaScript').questions, []);
});

test('"two of" needs two, and is asked about as a whole', () => {
  const split = (names) => names.map((n) => part(n, '', [n]));
  assert.deepEqual(texts(covered('At least two of Python, Go and Rust', split(['Python', 'Go', 'Rust']))), ['At least two of Python, Go and Rust']);
  assert.deepEqual(covered('At least two of Python, Go and Docker', split(['Python', 'Go', 'Docker'])).questions, []);
});

test('"/" stays a choice in the question', () => {
  const [q] = only({ required: ['Pandas/NumPy'] }, (id) => [{ ids: [id('Pandas/NumPy')], question: 'Have you worked with Pandas and NumPy?', kind: 'skill', names: [{ name: 'Pandas', also_called: [] }, { name: 'NumPy', also_called: [] }], match: 'all' }]).questions;
  assert.deepEqual([q.question, q.match], ['Have you worked with Pandas or NumPy? Which one?', 'one']);
});

test('a question about "it" is replaced by the whole sentence', () => {
  const whole = 'You use Docker and present it to customers';
  const input = plus((x) => { x.posting.must_have.push(whole); x.match.matched.push({ requirement: whole, priority: 'required', quotes: [], evidence: '', source_chunks: [] }); });
  const ask = (question) => questions(input, ([i]) => [{ ids: [i.id], question, kind: 'experience', names: [], match: 'all' }], { [whole]: [part('You use Docker', LINUX, ['Docker']), part('You present it to customers')] }).questions[0].question;
  assert.equal(ask('Have you presented it to customers?'), `Does this describe you: "${whole}"?`);
  assert.equal(ask('Have you presented Docker to customers?'), 'Have you presented Docker to customers?');
});

test('two things a person did with "or" between them are one choice, also when the model adds "You have"', () => {
  const whole = 'You have cut costs or made slow systems fast';
  const fast = 'Designed the PostgreSQL schema for the new pricing service and cut the slowest report query from 40 seconds to 2 seconds with indexes and query rewrites.';
  assert.deepEqual(covered(whole, [part('You have cut costs'), part('You have made slow systems fast', [fast])]).questions, []);
  assert.deepEqual(texts(covered(whole, [part('You have cut costs'), part('You have made slow systems fast')])), [whole]);
  // "and" keeps them apart.
  assert.deepEqual(texts(covered('You have cut costs and made slow systems fast', [part('You have cut costs'), part('You have made slow systems fast', [fast])])), ['You have cut costs']);
});

test('tools joined by "/" are separate tools, CI/CD is one', () => {
  assert.deepEqual(covered('Kafka/Redis and Docker', [part('Kafka/Redis', '', ['Kafka/Redis']), part('Docker', LINUX, ['Docker'])]).questions, []);
  const named = (text) => only({ required: [text] }, (id) => [tool(id(text), text)]).questions[0];
  assert.deepEqual([named('Pandas/NumPy').names, named('Pandas/NumPy').match], [['Pandas', 'NumPy'], 'one']);
  for (const one of ['CI/CD', 'TCP/IP', 'PL/SQL', 'S/4HANA']) assert.deepEqual([named(one).names, named(one).question], [[one], `Have you worked with ${one}?`]);
});

test('experience with a tool is never a question about interest', () => {
  const text = 'Not required, but nice: experience with Zig';
  const [q] = only({ required: [text] }, (id) => [tool(id(text), 'Zig', { question: 'Are you interested in experience with Zig?', kind: 'interest' })]).questions;
  assert.deepEqual([q.question, q.kind, q.names], ['Have you worked with Zig?', 'skill', ['Zig']]);
});

test('an "or" or "and" that the model leaves at the start of a part changes nothing', () => {
  const book = 'You have taught juniors or written a book';
  const mentored = ['Mentored 2 junior engineers through code reviews and pairing.'];
  assert.deepEqual(covered(book, [part('You have taught juniors', mentored), part('or written a book')]).questions, []);
  assert.deepEqual(texts(covered(book, [part('You have taught juniors'), part('or written a book')])), [book]);
  assert.deepEqual(texts(covered('Docker and leading a team', [part('Docker', LINUX, ['Docker']), part('and leading a team')])), ['leading a team']);
});

test('a choice is found when the model repeats the words that both options share', () => {
  const api = ['Practices: REST API design, automated testing, code review'];
  for (const [whole, a, b] of [
    ['You have designed an API or a database schema', 'You have designed an API', 'You have designed a database schema'],
    ['You have raised test coverage or introduced code reviews in a team', 'You have raised test coverage in a team', 'You have introduced code reviews in a team'],
    ['You have replaced a batch job with an API, or a monolith with services', 'You have replaced a batch job with an API', 'You have replaced a monolith with services'],
  ]) {
    assert.deepEqual(covered(whole, [part(a, api), part(b)]).questions, [], whole);
    assert.deepEqual(texts(covered(whole, [part(a), part(b)])), [whole]);
  }
  assert.deepEqual(texts(covered('You have designed an API and a database schema', [part('You have designed an API', api), part('You have designed a database schema')])), ['You have designed a database schema']);
});

test('a question never adds "or do you want to learn it?" by itself', () => {
  const ask = (text) => only({ required: [text] }, (id) => [tool(id(text), 'Kubernetes', { question: 'Have you worked with Kubernetes, or do you want to learn it?', match: 'one' })]).questions[0];
  const plainOne = ask('Kubernetes is nice to have');
  assert.deepEqual([plainOne.question, plainOne.match], ['Have you worked with Kubernetes?', 'all']);
  assert.match(ask('Kubernetes or the wish to learn it').question, /want to learn it/);
});

test('a quote that the model itself says is not enough does not count', () => {
  const line = 'A small web app that lets carriers book loading slots at a warehouse.';
  const servers = { ...part('have run servers yourself', [line]), shows: 'a web app for booking slots', proven: false };
  assert.deepEqual(texts(covered('You are at home on Linux and have run servers yourself', [part('You are at home on Linux', LINUX, ['Linux']), servers])), ['have run servers yourself']);
  // A skill that the CV lists is settled by code, whatever the model doubts.
  assert.deepEqual(covered('Docker and Linux', [{ ...part('Docker', [LINUX], ['Docker']), proven: false }, part('Linux', LINUX, ['Linux'])]).questions, []);
});

test('a choice of tools without a usable question is still asked as a tool question, once', () => {
  for (const text of ['Rust or Go', 'Experience with Rust or Go', 'Rust/Elixir']) {
    const options = text.includes('/') ? ['Rust', 'Elixir'] : ['Rust', 'Go'];
    for (const bad of [[], ['quality'], ['experience']]) {
      const r = only({ preferred: [text], keywords: options }, (id) => [...bad.map((kind) => ({ ids: [id(text)], question: 'rust?', kind, names: [], match: 'one' })), ...options.map((o) => tool(id(o), o))]);
      assert.deepEqual(r.questions.map((q) => [q.question, q.names]), [[`Have you worked with ${options.join(' or ')}? Which one?`, options]]);
    }
  }
  // More than a list of tools: the posting's own words.
  assert.match(only({ required: ['Shipped Rust or Go to space'] }, () => []).questions[0].question, /^Does this describe you/);
});

// Requirements that the CV matcher called missing. It can be wrong, so they go through the same check.
const gap = (requirement, parts, model = (items) => items.map((i) => tool(i.id, i.text)), keywords = []) => questions(plus((x) => {
  x.posting.nice_to_have.push(requirement); x.posting.keywords.push(...keywords); x.match.gaps.push(requirement);
}), model, parts ? { [requirement]: parts } : {});
const SERVERS = 'Python and Django backend, PostgreSQL database, simple JavaScript frontend, deployed with Docker on an AWS EC2 instance.';
const LINUX_GAP = 'You are at home on Linux and have run servers yourself.';

test('a gap that the CV does prove is not asked about, and is shown as covered', () => {
  const r = gap(LINUX_GAP, [part('You are at home on Linux', LINUX, ['Linux']), part('You have run servers yourself', SERVERS)]);
  assert.deepEqual([r.questions, r.next], [[], 'tailor']);
  assert.ok(r.covered.some((c) => c.requirement === LINUX_GAP && c.evidence.includes(LINUX)));
  assert.deepEqual(r.checked, [{ requirement: LINUX_GAP, missing: [] }]);
  assert.ok(r.coverage_before < 100, 'the fit score stays as the matcher made it');
});

test('only the missing part of a gap is asked about', () => {
  const r = gap(LINUX_GAP, [part('You are at home on Linux', LINUX, ['Linux']), part('You have run servers yourself')]);
  assert.deepEqual(texts(r), ['You have run servers yourself']);
  assert.match(r.reply, /Partly in your CV:\*\* You are at home on Linux.*not shown: You have run servers yourself/);
  assert.deepEqual(r.checked, [{ requirement: LINUX_GAP, missing: ['You have run servers yourself'] }]);
});

test('a gap with nothing proven gives one question for each thing, and is not called partly covered', () => {
  const whole = 'You are curious and you speak in public';
  const r = gap(whole, [part('You are curious'), part('You speak in public')]);
  assert.deepEqual(texts(r), ['You are curious', 'You speak in public']);
  assert.doesNotMatch(r.reply, /Partly/);
});

test('a gap stays a gap without a checklist, or with a quote that is not in the CV', () => {
  assert.deepEqual(texts(gap(LINUX_GAP)), [LINUX_GAP]);
  assert.deepEqual(texts(gap('Running big clusters', [part('Running big clusters', 'Ran 40 clusters')])), ['Running big clusters']);
});

test('a number of years closes a gap only when the quoted line has enough of them', () => {
  assert.deepEqual(gap('8+ years of Python', [part('8+ years of Python', PYTHON, ['Python'])], () => []).covered.filter((c) => /8/.test(c.requirement)), []);
  const r = gap('3+ years of Python and Kafka', [part('3+ years of Python', PYTHON, ['Python']), part('Kafka', '', ['Kafka'])]);
  assert.deepEqual([texts(r), r.not_askable], [['Kafka'], []]);
});

test('one proven option closes a gap, and the other option is not asked about as a keyword', () => {
  const r = gap('Kafka or Redis', [part('Kafka or Redis', 'Data: PostgreSQL, Redis', ['Kafka', 'Redis'])], undefined, ['Kafka']);
  assert.deepEqual([r.questions, r.next], [[], 'tailor']);
});

test('two questions in one are taken apart', () => {
  const r = gap(LINUX_GAP, null, (items) => [tool(items[0].id, '', { question: 'Are you at home on Linux, and have you run servers yourself?', kind: 'experience', names: [] })]);
  assert.deepEqual(r.questions.map((q) => q.question), ['Are you at home on Linux?', 'Have you run servers yourself?']);
  assert.ok(r.questions.every((q) => q.requirements[0] === LINUX_GAP));
  const choice = gap('You have taught or coached people', null, (items) => [tool(items[0].id, '', { question: 'Have you taught people, or have you coached them?', kind: 'experience', names: [] })]);
  assert.equal(choice.questions.length, 1);
});

test('"it" is clear when the part itself says what it is', () => {
  const whole = 'You know clean architecture, and you keep a system tidy as it grows';
  const r = gap(whole, [part('You know clean architecture'), part('you keep a system tidy as it grows')], (items) => [
    tool(items[0].id, '', { question: 'Do you know clean architecture?', kind: 'quality', names: [] }), tool(items[1].id, '', { question: 'Do you keep a system tidy as it grows?', kind: 'quality', names: [] })]);
  assert.deepEqual(r.questions.map((q) => q.question), ['Do you know clean architecture?', 'Do you keep a system tidy as it grows?']);
});

test('above 10, every requirement gets one question before any gets a second (C1)', () => {
  const pairs = ['calm', 'kind', 'brave', 'quick', 'neat', 'loyal'].map((x) => [`You are ${x}`, `you stay ${x}er`]);
  const whole = pairs.map((p) => p.join(' and '));
  const input = plus((x) => { x.posting.must_have.push(...whole); x.posting.nice_to_have.push('Interest in energy'); x.match.gaps.push(...whole, 'Interest in energy'); });
  const r = questions(input, (items) => items.map((i) => tool(i.id, '', { question: `Do you agree with this: ${i.text}?`, kind: 'quality', names: [] })), Object.fromEntries(whole.map((w, i) => [w, pairs[i].map((t) => part(t))])));
  assert.equal(r.questions.length, 10);
  const all = texts(r);
  assert.ok(all.includes('Interest in energy') && pairs.every(([first]) => all.includes(first)), all.join());
  assert.deepEqual(r.not_asked, pairs.slice(3).map((p) => p[1]));
});

test('code takes a sentence about "you" apart before the model sees it', () => {
  const clauses = (text) => run('List Requirements', { match: { matched: [], gaps: [text] }, cv }).requirements.map((r) => r.text);
  assert.deepEqual(clauses(LINUX_GAP), ['You are at home on Linux', 'You have run servers yourself.']);
  assert.deepEqual(clauses('You are curious and you learn quickly, and you are comfortable taking ownership of that learning.'), ['You are curious', 'you learn quickly', 'you are comfortable taking ownership of that learning.']);
  assert.deepEqual(clauses('You know what a clean architecture looks like, and you keep a system tidy as it grows'), ['You know what a clean architecture looks like', 'you keep a system tidy as it grows']);
  for (const whole of ['You have run software that others used, and you stayed with it afterwards', 'You write reports and present them', 'Python and Docker', 'You help people who are new and have questions', 'You have taught, or you have coached and you enjoyed neither or both']) assert.deepEqual(clauses(whole), [whole]);
});

test('separate parts that the model joined in one question get their own questions', () => {
  const whole = 'You are curious and you learn quickly';
  const join = (question) => gap(whole, [part('You are curious'), part('you learn quickly')], (items) => [{ ids: items.map((i) => i.id), question, kind: 'quality', names: [], match: 'all' }]).questions.map((q) => q.question);
  assert.deepEqual(join('Are you curious, and do you learn quickly?'), ['Are you curious?', 'Do you learn quickly?']);
  assert.deepEqual(join('Are you a curious and quick learner?'), ['Are you curious?', 'Do you learn quickly?']);
});

test('the posting\'s own words become a real question where that is safe', () => {
  const own = (text) => gap(text, null, () => []).questions[0].question;
  assert.equal(own('You have drive.'), 'Do you have drive?');
  assert.equal(own('You have run servers yourself'), 'Have you run servers yourself?');
  assert.equal(own('You have mentored people'), 'Have you mentored people?');
  assert.equal(own('You want to work with AI coding assistants.'), 'Do you want to work with AI coding assistants?');
  for (const text of ['You are not a lone wolf', 'You must be on site', 'You will travel', 'Good eye for detail', 'You are calm, and nothing scares you']) assert.equal(own(text), `Does this describe you: "${text}"?`);
});

test('a double question about a tool is taken apart too', () => {
  const r = gap(LINUX_GAP, null, (items) => [tool(items[0].id, 'Linux', { question: 'Are you at home on Linux, and have you run servers yourself?' })]);
  assert.deepEqual(r.questions.map((q) => [q.question, q.names]), [['Are you at home on Linux?', ['Linux']], ['Have you run servers yourself?', []]]);
});

test('a part of a gap that the model skips is still asked about', () => {
  assert.deepEqual(texts(gap(LINUX_GAP, [part('You are at home on Linux', LINUX, ['Linux'])])), ['You have run servers yourself.']);
});

test('proof for a gap counts only when the second look agrees', () => {
  const input = { match: { gaps: [LINUX_GAP], matched: full.match.matched }, cv };
  const listed = run('List Requirements', input);
  const checklist = listed.requirements.map((r) => ({ id: r.id, parts: [{ ...part(r.text, LINUX, []), proven: true }] }));
  const nodes = { 'List Requirements': listed, 'Check Every Part': { output: { checklist } } };
  const claims = run('List Claims', { output: { checklist } }, nodes);
  // Only the gap's two parts: what the CV matcher found itself needs no second look.
  assert.deepEqual(claims.claims.map((c) => [c.id, c.demand]), [[1, 'You are at home on Linux'], [2, 'You have run servers yourself.']]);
  assert.equal(claims.any, true);
  const after = (json) => run('Second Look', json, { ...nodes, 'List Claims': claims }).output.checklist.map((c) => c.parts[0].proven);
  const rest = full.match.matched.map(() => true);
  assert.deepEqual(after({ output: { verdicts: [{ id: 1, missing: '', enough: true }, { id: 2, missing: 'servers', enough: false }] } }), [true, false, ...rest]);
  assert.deepEqual(after({ output: { verdicts: [{ id: 1, missing: '', enough: true }] } }), [true, false, ...rest]);
  assert.deepEqual(after({ error: 'no answer' }), [false, false, ...rest]);
});

test('without proof for a gap there is no second look', () => {
  const listed = run('List Requirements', { match: { gaps: ['Kafka'], matched: [] }, cv });
  for (const json of [{ output: { checklist: [{ id: 1, parts: [part('Kafka')] }] } }, { error: 'no answer' }]) assert.equal(run('List Claims', json, { 'List Requirements': listed, 'Check Every Part': json }).any, false);
});

test('years in another job do not close a gap', () => {
  const text = 'Either an apprenticeship as a carpenter or 5 years on the job';
  assert.deepEqual(texts(gap(text, [part(text, 'Backend engineer with 5 years of professional experience building Python services')])), [text]);
});
