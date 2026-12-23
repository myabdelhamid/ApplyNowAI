// 44 CV Answers with the real model. tests/static/cv_answers.test.js covers what code checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkflow } = require('./helpers/n8n');
const fixture = (name) => require(`./fixtures/cv/${name}.json`);
const { match } = fixture('en_engineer_match');

const QUESTIONS = ['Kubernetes', 'Kafka', 'Terraform'].map((skill, i) => ({ n: i + 1, skill, requirement: match.gaps[i], priority: i ? 'preferred' : 'required' }));
const read = (message) => runWorkflow('apCvAnswers0000', { match, cv: fixture('john_master'), questions: QUESTIONS, message });

test('an unclear answer is asked again', async () => {
  const r = await read('1 maybe');
  assert.equal(r.status, 'unclear');
  assert.match(r.reply, /1\. Kubernetes/);
});

test('answers become facts for the letter', async () => {
  const r = await read('1 no, 2 yes: used it at Cargoline to send tracking events, 3 yes');
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.for_letter.gaps, [match.gaps[0]]);
  assert.equal(r.for_letter.confirmed.length, 2);
  assert.match(r.for_letter.confirmed[0].quote, /used it at Cargoline to send tracking events/);
});
