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

  test('an alternative that is not in the CV is still asked about (C1)', async () => {
    const input = plus(full, { keywords: ['Kafka', 'Redis'] });
    input.posting.must_have.push('Kafka or Redis');
    input.match.matched.push({ requirement: 'Kafka or Redis', priority: 'required', quotes: ['Data: PostgreSQL, Redis'], evidence: 'Data: PostgreSQL, Redis', source_chunks: [] });
    const r = await ask(input);
    assert.ok(r.covered.some((c) => c.requirement === 'Kafka or Redis'));
    assert.match(skills(r), /^Kafka$/);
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

  test('at most 10 questions, and the reply names the rest (C1)', async () => {
    const keywords = ['Kafka', 'Terraform', 'Helm', 'gRPC', 'Rust', 'Snowflake', 'Airflow', 'dbt', 'BigQuery', 'Elasticsearch', 'MongoDB', 'GraphQL'];
    const r = await ask(plus(full, { keywords, required: ['Hands-on Kubernetes experience'] }));
    assert.equal(r.questions.length, 10);
    assert.match(r.questions[0].skill, /Kubernetes/);
    assert.equal(r.not_asked.length, 3);
    for (const skill of r.not_asked) assert.ok(r.reply.includes(skill), `${skill} is not in the reply`);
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
    assert.doesNotMatch(r.reply, /Have you worked with/);
  });

  test('a gap is asked about even when its word is in the CV (C2)', async () => {
    const r = await ask(plus(full, { required: ['PostgreSQL administration'] }));
    assert.equal(r.next, 'ask');
    assert.equal(r.questions.length, 1);
    assert.match(skills(r), /PostgreSQL/);
  });
});
