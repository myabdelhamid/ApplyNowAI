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
