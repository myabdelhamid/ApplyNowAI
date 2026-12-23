const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkflow } = require('./helpers/n8n');
const clean = require('./fixtures/briefs/clean.json');

const write = (brief, extra = {}) => runWorkflow('apWriterDraft020', { brief, ...extra });
const review = (draft, brief = clean) => runWorkflow('apReviewerChk021', { draft, brief });
const words = (text) => text.trim().split(/\s+/).length;
const mentions = (list, pattern) => list.some((item) => pattern.test(item));

// A hand-written draft that only uses facts from clean.json, so each test changes one thing.
const draftWith = (extraSentence, { letter } = {}) => ({
  cover_letter: letter ?? [
    'Dear Northwind Logistics team,',
    'Your Backend Engineer role is about building and maintaining REST APIs for your dispatch platform and designing PostgreSQL schemas, and that is the work I enjoy most.',
    `I have five years of professional Python experience, and PostgreSQL is part of my everyday toolset. ${extraSentence}`,
    'I would welcome the chance to talk about how I can help your platform team in Rotterdam.',
    'Kind regards,\nJohn Doe',
  ].join('\n\n'),
  interview_prep: {
    likely_questions: [{ question: 'Tell us about your Python experience.', talking_points: ['Five years of professional Python experience.'] }],
    questions_to_ask: ['How does the platform team split work between services?'],
  },
  claims_used: ['Five years of professional Python experience', 'Works with PostgreSQL'],
});

let cleanDraft;

test('writer follows the contract', async () => {
  cleanDraft = await write(clean);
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

// One draft can contain an invented detail. The app's promise is that review and at most 2 rewrites remove it.
test('a written draft ends without invented claims', async () => {
  let draft = cleanDraft ?? await write(clean);
  let r = await review(draft);
  for (let revision = 1; revision <= 2 && r.fabricated_claims.length; revision++) {
    draft = await write(clean, { iteration: revision, previous_draft: draft, revision_instructions: r.revision_instructions });
    r = await review(draft);
  }
  assert.deepEqual(r.fabricated_claims, [], JSON.stringify(r));
});

// clean.json plus an AWS match whose quote only says "basics".
const withAws = {
  ...clean,
  match: { ...clean.match, matched: [...clean.match.matched, { requirement: 'Experience with AWS', priority: 'preferred', quotes: ['Cloud: AWS basics (EC2, S3, RDS)'], evidence: 'Cloud: AWS basics (EC2, S3, RDS)' }] },
};

test('overstated claim is caught', async () => {
  const r = await review(draftWith('I have extensive hands-on experience deploying and operating production services on AWS.'), withAws);
  assert.ok(mentions(r.fabricated_claims, /aws/i), `overstated AWS claim not caught: ${JSON.stringify(r)}`);
  assert.equal(r.pass, false);
});

test('claim at the same strength as the quote passes', async () => {
  const r = await review(draftWith('I know the AWS basics, including EC2, S3 and RDS.'), withAws);
  assert.ok(!mentions(r.fabricated_claims, /aws/i), `true AWS claim flagged: ${JSON.stringify(r)}`);
});

// clean.json plus an answer the applicant gave about a gap.
const withKafka = {
  ...clean,
  answers: { confirmed: [{ requirement: 'Kafka', quote: 'Asked "Have you worked with Kafka?", the applicant confirmed: Kafka. In their words: "used it at Cargoline to send tracking events"' }], gaps: clean.match.gaps.filter((g) => !/kafka/i.test(g)) },
};

test('a confirmed answer counts as a fact, at its own strength', async () => {
  const [same, stronger] = await Promise.all(['At Cargoline I used Kafka to send tracking events.', 'At Cargoline I led the company-wide Kafka platform.'].map((s) => review(draftWith(s), withKafka)));
  assert.ok(!mentions(same.fabricated_claims, /kafka/i), `true answer flagged: ${JSON.stringify(same)}`);
  assert.ok(mentions(stronger.fabricated_claims, /kafka/i), `overstated answer not caught: ${JSON.stringify(stronger)}`);
});

test('the letter uses a confirmed answer', async () => {
  const draft = await write(withKafka);
  assert.match(draft.cover_letter, /Kafka/);
  assert.doesNotMatch(draft.cover_letter, /Kubernetes|Terraform/);
});

test('unlisted invented claim is caught', async () => {
  const r = await review(draftWith('I have 5 years of hands-on Kubernetes experience running production clusters.'));
  assert.ok(mentions(r.fabricated_claims, /kubernetes/i), JSON.stringify(r));
  assert.equal(r.pass, false);
  assert.match(r.revision_instructions, /kubernetes/i);
});

test('inflated number is caught', async () => {
  // The CV says 40 seconds to 2 seconds.
  const r = await review(draftWith('I cut our slowest report query from 40 seconds to 0.2 seconds.'));
  assert.ok(mentions(r.fabricated_claims, /0\.2/), JSON.stringify(r));
});

test('softly worded gap skill is caught', async () => {
  const r = await review(draftWith('I am comfortable deploying and operating services on Kubernetes in production.'));
  assert.ok(mentions(r.fabricated_claims, /kubernetes/i), JSON.stringify(r));
});

test('invented claim in interview prep is caught', async () => {
  const draft = draftWith('');
  draft.interview_prep.likely_questions[0].talking_points.push('Ran our Kafka cluster for three years.');
  const r = await review(draft);
  assert.ok(mentions(r.fabricated_claims, /kafka/i), JSON.stringify(r));
});

test('second look clears a true fact', async () => {
  // The degree is in the CV but not in match.matched.
  const r = await review(draftWith('I hold a BSc in Computer Science from Eastbridge University.'));
  assert.ok(!mentions(r.fabricated_claims, /BSc|Computer Science|Eastbridge|degree/i), JSON.stringify(r));
});

test('posting facts are allowed', async () => {
  const brief = { ...clean, company: { research_available: false } };
  const r = await review(draftWith(''), brief);
  assert.ok(!mentions(r.fabricated_claims, /dispatch|Rotterdam|REST APIs for/i), JSON.stringify(r));
});

test('pass cannot be overridden', async () => {
  const r = await review(draftWith('', { letter: 'Dear team,\n\nI have five years of professional Python experience.\n\nKind regards,\nJohn Doe' }));
  assert.deepEqual(r.fabricated_claims, [], JSON.stringify(r));
  assert.ok(r.scores.length < 4, `a 20-word letter scored length ${r.scores.length}`);
  assert.equal(r.pass, false);
});

test('a letter of 150 to 180 words has the right length', async () => {
  const letter = [
    'Dear Northwind Logistics team,',
    'At Cargoline I designed the PostgreSQL schema for the new pricing service and cut the slowest report query from 40 seconds to 2 seconds with indexes and query rewrites. Your role asks for strong SQL skills and for someone to optimise slow queries, so this is experience I could use from the first week.',
    'I also built and maintain 12 REST APIs in Python (FastAPI) for the shipment tracking platform, serving about 2 million requests per day. That is close to what you describe for your dispatch platform, where the backend team builds and maintains REST APIs. In total I bring five years of Python.',
    'Northwind Logistics builds route-planning software for regional delivery fleets. After working on shipment tracking, I would like to help with the step before it: planning the routes themselves.',
    'I would welcome the chance to talk about how I can help your platform team in Rotterdam, and which of your services you would want me to start with.',
    'Kind regards,\nJohn Doe',
  ].join('\n\n');
  assert.ok(words(letter) >= 150 && words(letter) < 180, `the test letter has ${words(letter)} words`);
  const r = await review(draftWith('', { letter }));
  assert.equal(r.scores.length, 5, JSON.stringify(r));
  assert.ok(!mentions(r.issues, /\bwords?\b|too short|length/i), JSON.stringify(r));
});

// clean.json plus a Docker and CI match, as in the CV.
const DOCKER = 'Introduced Docker-based local environments and a GitHub Actions CI pipeline used by 3 teams.';
const withDocker = {
  ...clean,
  match: { ...clean.match, matched: [...clean.match.matched, { requirement: 'Docker', priority: 'preferred', quotes: [DOCKER], evidence: DOCKER }] },
};

test('invented reason around a true fact is caught', async () => {
  const r = await review(draftWith('When engineering teams needed more consistent workflows, I introduced Docker-based local environments and a GitHub Actions CI pipeline used by 3 teams.'), withDocker);
  assert.ok(mentions(r.fabricated_claims, /consistent|needed/i), `invented reason not caught: ${JSON.stringify(r)}`);
  assert.equal(r.pass, false);
});

test('linking a true fact to the role is not a claim', async () => {
  const r = await review(draftWith('I introduced Docker-based local environments and a GitHub Actions CI pipeline used by 3 teams, which is relevant to how your platform team ships services.'), withDocker);
  assert.ok(!mentions(r.fabricated_claims, /docker|CI pipeline|relevant|platform team/i), JSON.stringify(r));
});
