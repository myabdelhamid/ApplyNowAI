const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkflow } = require('./helpers/n8n');
const clean = require('./fixtures/briefs/clean.json');

const write = (brief) => runWorkflow('apWriterDraft020', { brief });
const words = (text) => text.trim().split(/\s+/).length;

test('writer follows the contract', async () => {
  const cleanDraft = await write(clean);
  const n = words(cleanDraft.cover_letter);
  // About 300 words is the target; a short honest letter is fine, a long one is not.
  assert.ok(n >= 150 && n <= 350, `letter has ${n} words`);
  assert.equal(cleanDraft.interview_prep.likely_questions.length, 5);
  assert.equal(cleanDraft.interview_prep.questions_to_ask.length, 3);
  assert.ok(cleanDraft.claims_used.length > 0);
  assert.doesNotMatch(cleanDraft.cover_letter, /I am writing to apply/i);
  // Gaps belong in interview prep, not in the letter.
  assert.doesNotMatch(cleanDraft.cover_letter, /kubernetes/i, 'the letter should not mention the Kubernetes gap');
});

// clean.json plus an answer the applicant gave about a gap.
const withKafka = {
  ...clean,
  answers: { confirmed: [{ requirement: 'Kafka', quote: 'Asked "Have you worked with Kafka?", the applicant confirmed: Kafka. In their words: "used it at Cargoline to send tracking events"' }], gaps: clean.match.gaps.filter((g) => !/kafka/i.test(g)) },
};

test('the letter uses a confirmed answer', async () => {
  const draft = await write(withKafka);
  assert.match(draft.cover_letter, /Kafka/);
  assert.doesNotMatch(draft.cover_letter, /Kubernetes|Terraform/);
});
