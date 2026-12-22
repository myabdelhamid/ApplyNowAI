// 41 CV Questions: what the CV covers, and what to ask about. C1 and C2 are items of the CV checklist.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { runWorkflow } = require('./helpers/n8n');
const cv = require('./fixtures/cv/john_master.json');
const engineer = require('./fixtures/cv/en_engineer_match.json');
const full = require('./fixtures/cv/full_match.json');

const ask = ({ posting, match }) => runWorkflow('apCvQuestions000', { posting, match, cv, session_id: 'test-questions' });
// A copy with extra keywords, and extra requirements the CV matcher found no proof for.
const plus = (base, { keywords = [], required = [], preferred = [] }) => {
  const copy = structuredClone(base);
  copy.posting.keywords.push(...keywords);
  copy.posting.must_have.push(...required);
  copy.posting.nice_to_have.push(...preferred);
  copy.match.gaps.push(...required, ...preferred);
  return copy;
};
const cases = require('./fixtures/cv/question_cases.json');
// Only these requirements and keywords are open.
const askOnly = ({ required = [], keywords = [] }) => ask({ posting: { ...full.posting, must_have: required, nice_to_have: [], keywords, responsibilities: [] }, match: { matched: [], gaps: required } });
const skills = (r) => r.questions.map((q) => q.skill).join(' | ');

describe('questions', { concurrency: 4 }, () => {
  test('missing skills are asked about, required ones first (C1)', async () => {
    const r = await ask(engineer);
    assert.equal(r.next, 'ask');
    assert.match(r.questions[0].skill, /Kubernetes/);
    assert.equal(r.questions[0].priority, 'required');
    for (const skill of [/Kafka/, /Terraform/]) assert.equal(r.questions.filter((q) => skill.test(q.skill)).length, 1, skills(r));
    assert.doesNotMatch(skills(r), /Python|PostgreSQL|REST/i);
    assert.deepEqual(r.questions.map((q) => q.n), r.questions.map((_, i) => i + 1));
    assert.equal(r.coverage_before, 60);
    assert.match(r.reply, /1\. .*Kubernetes.* \(required\)/);
    assert.match(r.reply, /`1 no, 2 yes/);
  });

  test('one proven choice is enough: the other one is not asked about (C1)', async () => {
    const input = plus(full, { keywords: ['Kafka', 'Redis'] });
    input.posting.must_have.push('Kafka or Redis');
    input.match.matched.push({ requirement: 'Kafka or Redis', priority: 'required', quotes: ['Data: PostgreSQL, Redis'], evidence: 'Data: PostgreSQL, Redis', source_chunks: [] });
    const r = await ask(input);
    assert.ok(r.covered.some((c) => c.requirement === 'Kafka or Redis'));
    assert.doesNotMatch(skills(r), /Kafka/);
  });

  test('years and degrees are gaps, not questions (C1)', async () => {
    const r = await ask(plus(engineer, { required: ['8+ years of professional experience', "Master's degree in Computer Science"] }));
    assert.ok(r.not_askable.some((g) => /8\+ years/.test(g)), r.not_askable.join());
    assert.ok(r.not_askable.some((g) => /Master/.test(g)), r.not_askable.join());
    assert.doesNotMatch(skills(r), /years|degree|master/i);
    assert.match(r.reply, /8\+ years/);
  });

  test('two gaps naming the same skill give one question', async () => {
    const r = await ask(plus(full, { required: ['Hands-on Kafka experience'], preferred: ['Kafka in production'], keywords: ['Kafka'] }));
    assert.equal(r.questions.filter((q) => /Kafka/.test(q.skill)).length, 1, skills(r));
    assert.equal(r.questions[0].priority, 'required');
  });

  test('more than 10 tools do not push each other out (C1)', async () => {
    const keywords = ['Kafka', 'Terraform', 'Helm', 'gRPC', 'Rust', 'Snowflake', 'Airflow', 'dbt', 'BigQuery', 'Elasticsearch', 'MongoDB', 'GraphQL'];
    const r = await ask(plus(full, { keywords, required: ['Hands-on Kubernetes experience'] }));
    // Tools that are only mentioned share one question, so none is lost.
    assert.equal(r.questions.length, 2);
    assert.match(r.questions[0].skill, /Kubernetes/);
    assert.deepEqual([...r.questions[1].names].sort(), [...keywords].sort());
    assert.deepEqual(r.not_asked, []);
  });

  test('one missing keyword or preferred requirement is asked about (C2)', async () => {
    const [keyword, preferred] = await Promise.all([ask(plus(full, { keywords: ['Kafka'] })), ask(plus(full, { preferred: ['Experience with Terraform'] }))]);
    assert.equal(keyword.next, 'ask');
    assert.equal(skills(keyword), 'Kafka');
    assert.equal(preferred.next, 'ask');
    assert.equal(preferred.questions.length, 1);
    assert.match(skills(preferred), /Terraform/);
    assert.equal(preferred.questions[0].priority, 'preferred');
  });

  test('when nothing is missing, the CV is made straight away (C2)', async () => {
    const r = await ask(full);
    assert.deepEqual([r.next, r.questions, r.missing], ['tailor', [], []]);
    assert.equal(r.result.status, 'done', JSON.stringify(r.result));
    assert.match(r.result.file_id, /^[0-9a-f-]{36}$/);
    assert.equal(r.reply, r.result.reply);
    assert.doesNotMatch(r.reply, /I have \d+ question/);
  });

  test('a gap is asked about even when its word is in the CV (C2)', async () => {
    const r = await ask(plus(full, { required: ['PostgreSQL administration'] }));
    assert.equal(r.next, 'ask');
    assert.equal(r.questions.length, 1);
    assert.match(skills(r), /PostgreSQL/);
  });

  cases.groups.forEach((group, i) => test(`hard requirements get a question that keeps their meaning, group ${i + 1}`, async () => {
    const r = await askOnly({ required: group.map((c) => c.text) });
    const wrong = [];
    for (const c of group) {
      // A requirement may be asked about in parts.
      const parts = [c.text, ...(r.checked.find((x) => x.requirement === c.text)?.missing ?? [])];
      const got = r.questions.filter((q) => q.requirements.some((t) => parts.includes(t)));
      const say = (what) => wrong.push(`${c.text}\n    ${what}: ${JSON.stringify(got.map((q) => [q.question, q.kind, q.names, q.match]))}`);
      if (c.skip) { if (got.length || !r.not_askable.includes(c.text)) say('should be a gap, not a question'); continue; }
      if (c.fair && !got.length && r.covered.some((x) => x.requirement === c.text)) continue;
      if (![c.count ?? 1].flat().includes(got.length)) { say('wrong number of questions'); continue; }
      if ((c.all ?? []).some((x) => !new RegExp(x, 'i').test(got.map((q) => q.question).join(' ')))) say('something is not asked about');
      for (const q of got) {
        if (!new RegExp(c.ask, 'i').test(q.question)) say('asks something else');
        if (c.not && new RegExp(c.not, 'i').test(q.question)) say('wrong wording');
        if (!c.kind.includes(q.kind)) say('wrong kind');
        if (c.names && [...q.names].sort().join() !== [...c.names].sort().join()) say('wrong names');
        if (c.has && !q.names.includes(c.has)) say('missing name');
        if (c.match && q.match !== c.match) say('wrong match');
        if (!['skill', 'certificate'].includes(q.kind) && q.names.length) say('a yes would add a skill');
      }
    }
    assert.equal(wrong.length, 0, `\n${wrong.join('\n')}`);
  }));

  // Small groups, as in a real posting. The CV matcher may call each requirement covered or missing: the questions stay the same.
  for (const called of ['covered', 'missing']) for (let i = 0; i < cases.covered.length; i += 5) test(`requirements called ${called}: every missing part is asked about, and nothing else, group ${i / 5 + 1}`, async () => {
    const group = cases.covered.slice(i, i + 5).filter((c) => !c.only || c.only === called);
    const matched = group.map((c) => ({ requirement: c.text, priority: 'required', quotes: [], evidence: '', source_chunks: [] }));
    const r = await ask({ posting: { ...full.posting, must_have: group.map((c) => c.text), nice_to_have: [], keywords: [], responsibilities: [] }, match: called === 'covered' ? { matched, gaps: [] } : { matched: [], gaps: group.map((c) => c.text) } });
    const left = r.questions.map((q) => q.question);
    const wrong = [];
    for (const c of group) for (const m of c.missing) {
      const at = left.findIndex((q) => new RegExp(m, 'i').test(q));
      if (at < 0) wrong.push(`${c.text}: ${m} is not asked about`); else left.splice(at, 1);
    }
    const extra = left.filter((q) => !group.some((c) => c.borderline && new RegExp(c.borderline, 'i').test(q)));
    assert.deepEqual([wrong, extra], [[], []], JSON.stringify(r.partly));
  });

  test('keywords: one tool under two names is asked once, look-alikes stay apart', async () => {
    const r = await askOnly({ keywords: ['K8s', 'Kubernetes', 'Postgres', 'Java', 'MySQL', 'Docker Swarm', 'C', 'C++'] });
    const all = r.questions.map((q) => q.question).join('\n');
    assert.equal(r.questions.filter((q) => /K8s|Kubernetes/.test(q.question)).length, 1, all);
    assert.doesNotMatch(all, /Postgres/);
    assert.match(r.reply, /another name:\*\* Postgres \(PostgreSQL\)/);
    // The CV has JavaScript, SQL and Docker, which are other things.
    for (const name of ['Java', 'MySQL', 'Docker Swarm', 'C', 'C++']) assert.equal(r.questions.filter((q) => q.names.length === 1 && q.names[0] === name).length, 1, `${name}\n${all}`);
  });
});
