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
});
const buildReply = ({ brief, draft }, outputs) => new Function('$', '$json', node('Build Reply').parameters.jsCode)(dollar({ 'Writer Input': { brief }, ...outputs }), draft)[0].json.output;
const answerReply = (json, outputs) => {
  const expression = node('Answer Reply').parameters.assignments.assignments[0].value.replace(/^=\{\{|\}\}$/g, '');
  return new Function('$', '$json', `return (${expression});`)(dollar(outputs), json);
};
const session = (draft) => ({ 'Load Session': { draft } });
const change = (demo) => ({ Config: { public_demo: demo }, 'Follow-up Agent': agent, ...session({ cover_letter: 'Dear team' }) });

// The first reply after a posting: the fit, then the questions.
const HINT = 'Reply "Tailor my CV" for a one-page CV, or "Write a cover letter" for a letter with interview prep.';
const postingReply = (asked, company = { research_available: false }, research = null, match = {}, posting = {}) => {
  const { brief } = work(company);
  Object.assign(brief.match, match);
  Object.assign(brief.posting, posting);
  return new Function('$', '$json', node('Questions Result').parameters.jsCode)(dollar({ 'Build State': { research }, 'Build Brief': { brief } }), asked)[0].json;
};
const asking = { next: 'ask', reply: '1. Have you worked with Kafka?', questions: [{ n: 1 }] };

test('a posting gives the fit, then the questions, and no letter yet', () => {
  const { output, cv } = postingReply(asking);
  assert.match(output, /^## Fit[^]*\n## Questions\n\n1\. Have you worked with Kafka\?$/);
  assert.doesNotMatch(output, /Cover letter|Tailor my CV/);
  assert.equal(cv.status, 'asking');
});

test('the first reply names the job, because there is no letter that does', () => {
  assert.match(postingReply(asking, undefined, null, {}, { role_title: 'Backend Engineer', company: 'Northwind' }).output, /\*\*Job:\*\* Backend Engineer at Northwind\n/);
  assert.doesNotMatch(postingReply(asking).output, /\*\*Job:|undefined/);
});

test('without questions, both documents are offered at once', () => {
  const { output, cv } = postingReply({ next: 'none', reply: 'I have no questions.', questions: [] });
  assert.ok(output.endsWith(`I have no questions.\n\n${HINT}`), output);
  assert.equal(cv.status, 'answered');
});

test('if the questions fail, the fit still arrives', () => {
  const { output, cv } = postingReply({ error: 'timeout' });
  assert.match(output, /^## Fit/);
  assert.doesNotMatch(output, /## Questions|undefined/);
  assert.ok(output.endsWith(HINT));
  assert.equal(cv, null);
});

test('a profile that is not loaded is said in the first reply', () => {
  assert.match(postingReply(asking, undefined, null, { warning: 'Profile not loaded, run 00 Ingest Profile' }).output, /Profile not loaded/);
});

test('company research links its sources', () => {
  const sources = ['https://about.example.com/company', 'https://news.example.org/a_(b)'];
  const { output } = postingReply(asking, { research_available: true, summary: 'Makes things.' }, { sources });
  assert.match(output, /\*\*Company:\*\* Makes things\./);
  assert.match(output, /Sources: \[about\.example\.com\]\(https:\/\/about\.example\.com\/company\), \[news\.example\.org\]\(https:\/\/news\.example\.org\/a_%28b%29\)/);
});

test('no research shows no sources', () => assert.doesNotMatch(postingReply(asking).output, /Sources:/));

for (const [name, run] of [
  ['revision', (demo) => buildReply(work({ research_available: false }), change(demo))],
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
const full = (letter, posting = {}) => {
  const w = work({ research_available: false });
  w.brief.posting = { nice_to_have: [], role_title: 'Backend Engineer (Python)', ...posting };
  w.draft.cover_letter = letter;
  return buildReply(w, { ...session(null), Config: { public_demo: false } });
};
const LETTER = 'Dear Hiring Team,\n\nI built 12 REST APIs.\n\nKind regards,\nJohn Doe';

test('the reply to a first letter starts with the letter, not with how the agents worked', () => {
  const reply = full(LETTER);
  assert.match(reply, /^## Cover letter/);
  assert.match(reply, /Reply "Tailor my CV" to get a one-page CV for this job\.$/);
  assert.doesNotMatch(reply, /## Fit|What I changed|How I worked|\*\*Plan\*\*|## Warnings/);
});

test('after a tailored CV, the letter does not offer one again', () => {
  const reply = (cv) => buildReply({ ...work({ research_available: false }) }, { ...session(null), Config: { public_demo: false }, 'Resolve Type': { cv } });
  assert.doesNotMatch(reply({ status: 'answered', made: true }), /Tailor my CV/);
  for (const cv of [{ status: 'answered' }, null]) assert.match(reply(cv), /Reply "Tailor my CV"/);
});

test('a changed letter starts with what changed', () => {
  const reply = buildReply(work({ research_available: false }), change(false));
  assert.match(reply, /^## What I changed/);
});

test('a first letter asked for in other words is not called a change', () => {
  const reply = buildReply(work({ research_available: false }), { ...change(false), ...session(null) });
  assert.doesNotMatch(reply, /What I changed/);
  assert.match(reply, /\*\*Not added:\*\*/);
});

test('a profile that is not loaded is said with the letter', () => {
  const w = work({ research_available: false });
  w.brief.match.warning = 'Profile not loaded, run 00 Ingest Profile';
  assert.match(buildReply(w, { ...session(null), Config: { public_demo: false } }), /## Warnings\n\n- Profile not loaded/);
});

test('the letter reads like an email', () => {
  // Two spaces keep the name on its own line in the chat.
  assert.ok(full(LETTER).includes(
    '## Cover letter\n\n**Subject:** Application for Backend Engineer (Python): John Doe\n\nDear Hiring Team,\n\nI built 12 REST APIs.\n\nKind regards,  \nJohn Doe\n\n## Interview prep'));
});

test('the subject follows the language of the letter, not of the posting', () => {
  const german = 'Sehr geehrtes Hiring-Team,\n\nText.\n\nMit freundlichen Grüßen\nJohn Doe';
  assert.match(full(german, { posting_language: 'en' }), /\*\*Subject:\*\* Bewerbung als Backend Engineer \(Python\): John Doe\n/);
});

test('a letter without a separate name line gets a subject without a name', () => {
  assert.match(full('Dear team, I built 12 REST APIs for a shipment platform.'), /\*\*Subject:\*\* Application for Backend Engineer \(Python\)\n/);
});
