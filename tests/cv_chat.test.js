// The questions in the chat, and the CV and the letter made from the answers.
// Most tests start from a saved session, so they don't need a full posting run.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql, sqlRun, withEnv } = require('./helpers/n8n');
const fixture = (name) => structuredClone(require(`./fixtures/cv/${name}.json`));
const engineerText = fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', 'en_engineer.txt'), 'utf8');

const quote = (value) => `'${(typeof value === 'string' ? value : JSON.stringify(value)).replace(/'/g, "''")}'`;
// A chat after the posting: no letter yet, and no questions asked. The first command asks them.
async function session({ posting, match }) {
  const id = newSessionId();
  const brief = { posting, match, company: { research_available: false }, user_prefs: {} };
  await sqlRun(`INSERT INTO app_sessions (session_id, brief) VALUES (${quote(id)}, ${quote(brief)})`);
  return id;
}
const section = (reply, heading) => reply.split(/\n(?=## )/).find((x) => x.startsWith(`## ${heading}`)) ?? '';
const state = async (id) => (await sql(`select cv from app_sessions where session_id = ${quote(id)}`))[0]?.cv;
const pdfLink = (reply) => reply.match(/\((http[^)]*type=pdf)\)/)?.[1];
async function download(reply) {
  const url = pdfLink(reply);
  assert.ok(url, `no PDF link in: ${reply}`);
  const res = await fetch(url);
  return { res, body: Buffer.from(await res.arrayBuffer()) };
}
const pages = (pdf) => require('node:child_process').execFileSync('docker', ['compose', 'exec', '-T', 'cv-renderer', 'pdfinfo', '-'], { input: pdf, encoding: 'utf8' }).match(/^Pages:\s+(\d+)/m)[1];

describe('chat', { concurrency: 3 }, () => {
  test('before any posting, it asks for one', async () => {
    assert.match(await chat('Tailor my CV', newSessionId()), /Paste a job posting/);
  });

  test('posting, questions, answers, then a CV and a letter from the same answers', async () => {
    const id = newSessionId();
    const questions = await chat(engineerText, id);
    assert.match(questions, /## Fit[^]*## Questions[^]*\d\. .*Kafka/);
    assert.doesNotMatch(questions, /## Cover letter/);
    assert.equal((await state(id)).status, 'asking');
    for (const command of ['Tailor my CV', 'Write a cover letter']) assert.match(await chat(command, id), /Please answer these first[^]*Kafka/);

    const n = (skill) => questions.match(new RegExp(`(\\d+)\\. [^\\n]*${skill}`))[1];
    const saved = await chat(`${n('Kubernetes')} no, ${n('Kafka')} yes: used it at Cargoline to send tracking events, ${n('Terraform')} yes`, id);
    assert.match(saved, /I saved your answers/);
    assert.equal(pdfLink(saved), undefined);
    assert.equal((await state(id)).status, 'answered');

    const reply = await chat('Tailor my CV', id);
    const { res, body } = await download(reply);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/pdf/);
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="John_Doe_CV.pdf"');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.equal(pages(body), '1');
    const tex = await (await fetch(pdfLink(reply).replace('type=pdf', 'type=tex'))).text();
    assert.match(tex, /\\documentclass/);
    assert.match(tex, /Kafka/);

    assert.equal((await state(id)).made, true);
    const written = await chat('Write a cover letter', id);
    // The CV is already made, so the letter doesn't offer it again.
    assert.doesNotMatch(written, /Tailor my CV/);
    const letter = section(written, 'Cover letter');
    assert.match(letter, /Kafka/);
    assert.doesNotMatch(letter, /Kubernetes/);
    const [{ brief }] = await sql(`select brief from app_sessions where session_id = ${quote(id)}`);
    assert.ok(brief.match.gaps.some((g) => /Kafka/.test(g)), 'the match must stay as it was');

    // The answers are kept, so the CV can be made again, also after the letter.
    assert.ok(pdfLink(await chat('Tailor my CV', id)));

    // A new posting starts fresh.
    await chat(engineerText, id);
    const [fresh] = await sql(`select cv, draft, brief from app_sessions where session_id = ${quote(id)}`);
    assert.deepEqual([fresh.cv.status, fresh.cv.answers, fresh.cv.made, fresh.draft, fresh.brief.answers], ['asking', [], undefined, null, undefined]);
  });

  test('when the CV covers everything, both documents are offered at once (C2)', async () => {
    const id = await session(fixture('full_match'));
    const reply = await chat('Tailor my CV', id);
    assert.match(reply, /I have no questions[^]*"Tailor my CV"[^]*"Write a cover letter"/);
    assert.equal((await state(id)).status, 'answered');
    const { body } = await download(await chat('Tailor my CV', id));
    assert.equal(pages(body), '1');
    // No questions are open, so this is a normal follow-up.
    assert.doesNotMatch(await chat('1 yes', id), /I saved your answers/);
  });

  test('one missing keyword gives one question, and a plain yes answers it', async () => {
    const input = fixture('full_match');
    input.posting.keywords.push('Kafka');
    const id = await session(input);
    const reply = await chat('Write a cover letter', id);
    assert.equal(reply.match(/^\d+\. /gm).length, 1);
    assert.match(await chat('yes, used it at Cargoline to send tracking events', id), /I saved your answers/);
  });

  test('a long answer with a link is read as an answer', async () => {
    const id = await session(fixture('en_engineer_match'));
    await chat('Tailor my CV', id);
    const reply = await chat(`1 no, 2 yes: used it at Cargoline to send tracking events, as described on https://example.com/work ${'and we kept it running for the whole team '.repeat(9)}, 3 no`, id);
    assert.match(reply, /I saved your answers/);
  });

  test('while questions are open, other messages still work, but no letter starts', async () => {
    const id = await session(fixture('en_engineer_match'));
    await chat('Tailor my CV', id);
    assert.match(await chat('I used Kafka at Cargoline', id), /questions are still open[\s\S]*1 no, 2 yes/);
    assert.match(await chat('Can you write the letter in German?', id), /Please answer these first/);
    assert.equal((await state(id)).status, 'asking');
  });

  test('a wrong file link gives 404', async () => {
    for (const query of ['id=00000000-0000-4000-8000-000000000000&type=pdf', 'id=abc&type=pdf', '']) {
      assert.equal((await fetch(`http://localhost:5678/webhook/applypilot-cv?${query}`)).status, 404, query);
    }
  });
});

test('demo mode: every message counts towards the daily limit', async () => {
  const [{ n }] = await sql("select count(*)::int as n from demo_messages where at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'");
  await withEnv({ APPLYPILOT_PUBLIC_DEMO: 'true', APPLYPILOT_DAILY_MESSAGE_LIMIT: String(n + 2) }, async () => {
    const id = await session(fixture('en_engineer_match'));
    assert.match(await chat('Tailor my CV', id), /I have \d+ questions?:/);
    assert.match(await chat('none', id), /I saved your answers/);
    assert.match(await chat('Tailor my CV', id), /reached today's limit/);
  });
  await sqlRun("DELETE FROM demo_messages WHERE session_id LIKE 'test-%'");
});
