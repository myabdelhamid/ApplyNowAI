// Runs the reply-building code of 01 Main Orchestrator offline, with stand-ins for the other nodes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', '01_main_orchestrator.json'), 'utf8'));
const node = (name) => main.nodes.find((n) => n.name === name);
const FACT = 'led a team of 50';

// $('Node') returns the given output, or a node that never ran.
const dollar = (outputs) => (name) => ({ isExecuted: name in outputs, first: () => ({ json: outputs[name] }) });

const agent = { output: { kind: 'revision', reply: 'Shortened.', new_facts: [FACT] } };
const work = (company) => ({
  brief: { posting: { nice_to_have: [] }, company, match: { fit_score: 80, matched: [], gaps: [] } },
  draft: { cover_letter: 'Dear team', interview_prep: { likely_questions: [], questions_to_ask: [] } },
  review: { pass: true, fabricated_claims: [], issues: [], scores: { requirement_coverage: 5, factual_grounding: 5, tone: 5, length: 5 } },
  history: [[]],
  iteration: 0,
});
const buildReply = (json, outputs) => new Function('$', '$json', node('Build Reply').parameters.jsCode)(dollar(outputs), json)[0].json.output;
const answerReply = (json, outputs) => {
  const expression = node('Answer Reply').parameters.assignments.assignments[0].value.replace(/^=\{\{|\}\}$/g, '');
  return new Function('$', '$json', `return (${expression});`)(dollar(outputs), json);
};
const newPosting = (research) => ({ Config: { public_demo: false }, 'Build State': { plan: { steps: [] }, skipped: [], research } });

test('company research links its sources', () => {
  const sources = ['https://about.example.com/company', 'https://news.example.org/a_(b)'];
  const reply = buildReply(work({ research_available: true, summary: 'Makes things.' }), newPosting({ research_available: true, sources }));
  assert.match(reply, /\*\*Company:\*\* Makes things\./);
  assert.match(reply, /Sources: \[about\.example\.com\]\(https:\/\/about\.example\.com\/company\), \[news\.example\.org\]\(https:\/\/news\.example\.org\/a_%28b%29\)/);
});

test('no research shows no sources', () => {
  assert.doesNotMatch(buildReply(work({ research_available: false }), newPosting(null)), /Sources:/);
});

for (const [name, run] of [
  ['revision', (demo) => buildReply(work({ research_available: false }), { Config: { public_demo: demo }, 'Follow-up Agent': agent })],
  ['answer', (demo) => answerReply(agent, { Config: { public_demo: demo } })],
]) {
  test(`${name}: demo visitors aren't told to edit files`, () => {
    const reply = run(true);
    assert.match(reply, /\*\*Not added:\*\* "led a team of 50"/);
    assert.match(reply, /demo/);
    assert.doesNotMatch(reply, /cv\.md|Ingest/);
  });
  test(`${name}: your own copy still says where to add the fact`, () => {
    assert.match(run(false), /data\/profile\/cv\.md, run 00 Ingest Profile/);
  });
}

// What the visitor sees: results, not how the agents got there.
const full = (letter, config = {}, extra = {}, posting = {}) => {
  const w = work({ research_available: false });
  w.brief.posting = { nice_to_have: [], role_title: 'Backend Engineer (Python)', ...posting };
  w.draft.cover_letter = letter;
  return buildReply({ ...w, ...extra }, { ...newPosting(null), Config: { public_demo: false, ...config } });
};
const LETTER = 'Dear Hiring Team,\n\nI built 12 REST APIs.\n\nKind regards,\nJohn Doe';

test('the reply starts with the fit, not with how the agents worked', () => {
  const reply = full(LETTER, {}, { history: [['invented claim'], []], iteration: 1 });
  assert.match(reply, /^## Fit/);
  assert.doesNotMatch(reply, /How I worked|\*\*Plan\*\*|Review:|Scores:|Caught and removed/);
});

test('a revision shows no review scores either', () => {
  const reply = buildReply(work({ research_available: false }), { Config: { public_demo: false }, 'Follow-up Agent': agent });
  assert.match(reply, /^## What I changed/);
  assert.doesNotMatch(reply, /Review:|Scores:/);
});

test('a letter that failed the review still gets its warnings', () => {
  const review = { pass: false, fabricated_claims: ['5 years of Kubernetes'], issues: ['Too long'], scores: {} };
  assert.match(full(LETTER, {}, { review }), /## Warnings\n\n- Unsupported claim still in the letter: "5 years of Kubernetes"[^\n]*\n- Too long/);
});

test('a forced test says so and shows what was caught', () => {
  const reply = full(LETTER, { writer_test_instruction: 'I know Kubernetes.' }, { history: [['I know Kubernetes.'], []], iteration: 1 });
  assert.match(reply, /^## Forced test\n/);
  assert.match(reply, /\*\*Caught and removed\*\*\n- "I know Kubernetes\." \(draft 1\)/);
});

test('the letter reads like an email', () => {
  // Two spaces keep the name on its own line in the chat.
  assert.ok(full(LETTER).includes(
    '## Cover letter\n\n**Subject:** Application for Backend Engineer (Python): John Doe\n\nDear Hiring Team,\n\nI built 12 REST APIs.\n\nKind regards,  \nJohn Doe\n\n## Interview prep'));
});

test('the subject follows the language of the letter, not of the posting', () => {
  const german = 'Sehr geehrtes Hiring-Team,\n\nText.\n\nMit freundlichen Grüßen\nJohn Doe';
  assert.match(full(german, {}, {}, { posting_language: 'en' }), /\*\*Subject:\*\* Bewerbung als Backend Engineer \(Python\): John Doe\n/);
});

test('a letter without a separate name line gets a subject without a name', () => {
  assert.match(full('Dear team, I built 12 REST APIs for a shipment platform.'), /\*\*Subject:\*\* Application for Backend Engineer \(Python\)\n/);
});
