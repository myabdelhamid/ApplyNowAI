// Scores the CV questions on real postings. Needs the local n8n with the test workflows and John Doe's profile:
//   ./scripts/import-workflows.sh --with-test-harness
//   node scripts/eval-questions.js --set tune
// Postings are text files in tests/fixtures/real/postings/<tune|holdout>/, which git ignores.
// A model grades every item. holdout prints totals only: whoever changes the prompt must not see its details.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { runWorkflow } = require('../tests/helpers/n8n');
const cv = require('../tests/fixtures/cv/john_master.json');
const cases = require('../tests/fixtures/cv/question_cases.json');

const { values: args } = parseArgs({ options: {
  set: { type: 'string', default: 'tune' },
  workflow: { type: 'string', default: 'apCvQuestions000' },
  label: { type: 'string', default: 'current' },
} });
if (!['tune', 'holdout'].includes(args.set)) throw new Error('--set must be tune or holdout');

const root = path.join(__dirname, '..');
const real = path.join(root, 'tests', 'fixtures', 'real');
const VERDICTS = ['good', 'wrongly_covered', 'lost', 'wrong_meaning', 'wrong_names', 'needless'];
const AT_ONCE = 4;

// The items and the CV lines come from the workflow's own first node, so every version is graded on the same list.
const prepare = new Function('$json', require('../workflows/41_cv_questions.json').nodes.find((n) => n.name === 'Prepare').parameters.jsCode);

async function twice(fn) {
  try { return await fn(); } catch { return fn(); }
}

// The analysis and the CV match of a posting are made once and kept, so two versions get the same input.
async function analysed(name, text) {
  const cache = path.join(real, 'eval', 'cache', name + '.json');
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const posting = await twice(() => runWorkflow('apWorkerAnalyz10', { posting_text: text }));
  const match = await twice(() => runWorkflow('apWorkerMatche12', { posting: posting.posting ?? posting }));
  const input = { posting: posting.posting ?? posting, match: match.match ?? match };
  if (!Array.isArray(input.posting.must_have) || !Array.isArray(input.match.matched)) throw new Error('unexpected analysis: ' + JSON.stringify(input).slice(0, 200));
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, JSON.stringify(input, null, 2));
  return input;
}

async function score({ name, input }) {
  const { items, cv_lines, about } = prepare({ ...input, cv })[0].json;
  const started = Date.now();
  try {
    const r = await runWorkflow(args.workflow, { ...input, cv, session_id: 'eval' });
    const seconds = (Date.now() - started) / 1000;
    if (!r.next) throw new Error('no result');
    const result = {
      covered: r.covered.map((c) => c.requirement), partly: r.partly, gaps: r.not_askable, left_out: r.not_asked,
      questions: r.questions.map(({ question, requirements, names, match }) => ({ question, requirements, names, match })),
      other_names: (r.reply.match(/another name:\*\* (.*)/)?.[1] ?? '').split(', ').filter(Boolean),
    };
    const { verdicts } = await twice(() => runWorkflow('apQuestionJudge0', { job: about, items: items.map(({ id, type, text }) => ({ id, type, text })), cv: cv_lines, result }));
    return { name, seconds, asked: r.questions.length, tailored: r.next === 'tailor', result, items: items.map((i) => ({ ...i, ...(verdicts.find((v) => v.id === i.id) ?? { verdict: 'ungraded', why: '' }) })) };
  } catch (error) {
    return { name, failed: error.message.slice(0, 200), items: items.map((i) => ({ ...i, verdict: 'lost', why: 'the run failed' })) };
  }
}

async function main() {
  const dir = path.join(real, 'postings', args.set);
  const jobs = fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((f) => ({ name: f.replace('.txt', ''), load: () => analysed(args.set + '-' + f.replace('.txt', ''), fs.readFileSync(path.join(dir, f), 'utf8')) }));
  if (args.set === 'tune') {
    const texts = [...cases.groups.flat(), ...cases.covered].map((c) => c.text);
    const posting = { company: 'Example GmbH', role_title: 'Specialist', location: 'Berlin', nice_to_have: [], keywords: [], responsibilities: [] };
    for (let i = 0; i < texts.length; i += 5) jobs.push({ name: 'cases-' + (i / 5 + 1), load: async () => ({ posting: { ...posting, must_have: texts.slice(i, i + 5) }, match: { matched: [], gaps: texts.slice(i, i + 5) } }) });
  }
  const done = [];
  const queue = [...jobs];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      done.push(await score({ name: job.name, input: await job.load() }));
      process.stderr.write('.');
    }
  }));
  process.stderr.write('\n');
  done.sort((a, b) => jobs.findIndex((j) => j.name === a.name) - jobs.findIndex((j) => j.name === b.name));

  const all = done.flatMap((d) => d.items);
  const count = (v) => all.filter((i) => i.verdict === v).length;
  const requirements = all.filter((i) => i.type === 'requirement').length;
  const percent = (n, of) => ((100 * n) / of).toFixed(1) + '%';
  const seconds = done.filter((d) => d.seconds && !d.tailored).map((d) => d.seconds).sort((a, b) => a - b);
  const lines = [
    `${args.set}, ${args.label}: ${done.length} postings, ${all.length} items, ${requirements} requirements`,
    `good: ${percent(count('good'), all.length)}   wrongly_covered: ${percent(count('wrongly_covered'), requirements)} of the requirements`,
    [...VERDICTS, 'ungraded'].map((v) => `${v} ${count(v)}`).join(', '),
    `failed runs: ${done.filter((d) => d.failed).length}   questions per posting: ${(done.reduce((s, d) => s + (d.asked ?? 0), 0) / done.length).toFixed(1)}   seconds: median ${seconds[Math.floor(seconds.length / 2)]?.toFixed(1)}, slowest ${seconds.at(-1)?.toFixed(1)}`,
  ];
  console.log(lines.join('\n'));
  if (args.set === 'tune') {
    const report = path.join(real, 'eval', `tune-${args.label}`);
    fs.writeFileSync(report + '.json', JSON.stringify(done, null, 1));
    fs.writeFileSync(report + '.md', [...lines, '', ...done.flatMap((d) => [`## ${d.name}${d.failed ? ' FAILED: ' + d.failed : ''}`, ...d.items.map((i) => `- ${i.verdict}: ${i.text} | ${i.why}`), ''])].join('\n'));
    console.log(`Details: ${path.relative(root, report)}.md`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
