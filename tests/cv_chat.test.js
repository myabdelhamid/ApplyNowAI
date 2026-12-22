// "Tailor my CV" in the chat, from the first message to the downloaded PDF.
// Most tests start from a saved session, so they don't need a full posting run.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chat, newSessionId, sql, sqlRun, withEnv } = require('./helpers/n8n');
const fixture = (name) => structuredClone(require(`./fixtures/cv/${name}.json`));
const engineerText = fs.readFileSync(path.join(__dirname, 'fixtures', 'postings', 'en_engineer.txt'), 'utf8');

const LETTER = 'Dear hiring team,\n\nI build Python services and REST APIs for logistics companies. At Cargoline I designed the PostgreSQL schema for the pricing service and cut the slowest report query from 40 seconds to 2 seconds.\n\nI would like to bring this experience to your platform team.\n\nKind regards,\nJohn Doe';
const quote = (value) => `'${(typeof value === 'string' ? value : JSON.stringify(value)).replace(/'/g, "''")}'`;
async function session({ posting, match }) {
  const id = newSessionId();
  const brief = { posting, match, company: { research_available: false }, user_prefs: {} };
  const draft = { cover_letter: LETTER, interview_prep: { likely_questions: [], questions_to_ask: [] } };
  const review = { pass: true, fabricated_claims: [], issues: [], scores: { requirement_coverage: 5, factual_grounding: 5, tone: 5, length: 5 } };
  await sqlRun(`INSERT INTO app_sessions (session_id, brief, draft, review) VALUES (${quote(id)}, ${quote(brief)}, ${quote(draft)}, ${quote(review)})`);
  return id;
}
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

  test('posting, questions, answers, PDF', async () => {
    const id = newSessionId();
    assert.match(await chat(engineerText, id), /Reply "Tailor my CV" to get a one-page CV for this job\.$/);
    const questions = await chat('Tailor my CV', id);
    assert.match(questions, /\d\. .*Kafka/);
    assert.equal((await state(id)).status, 'asking');
    const n = (skill) => questions.match(new RegExp(`(\\d+)\\. [^\\n]*${skill}`))[1];
    const reply = await chat(`${n('Kubernetes')} no, ${n('Kafka')} yes: used it at Cargoline to send tracking events, ${n('Terraform')} yes`, id);
    const { res, body } = await download(reply);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/pdf/);
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="John_Doe_CV.pdf"');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    assert.equal(pages(body), '1');
    assert.equal((await state(id)).status, 'done');
    const tex = await fetch(pdfLink(reply).replace('type=pdf', 'type=tex'));
    assert.match(await tex.text(), /\\documentclass/);
  });

  test('when the CV covers everything, the first reply has the PDF (C2)', async () => {
    const id = await session(fixture('full_match'));
    const reply = await chat('Tailor my CV', id);
    const { body } = await download(reply);
    assert.equal(pages(body), '1');
    assert.doesNotMatch(reply, /Have you worked with/);
    assert.deepEqual(await state(id), { status: 'done', questions: [] });
    // No questions are open, so this is a normal follow-up.
    assert.equal(pdfLink(await chat('1 yes', id)), undefined);
  });

  test('one missing keyword gives one question and no PDF (C2), and a plain yes answers it', async () => {
    const input = fixture('full_match');
    input.posting.keywords.push('Kafka');
    const id = await session(input);
    const reply = await chat('Tailor my CV', id);
    assert.equal(reply.match(/^\d+\. /gm).length, 1);
    assert.equal(pdfLink(reply), undefined);
    assert.ok(pdfLink(await chat('yes, used it at Cargoline to send tracking events', id)));
  });

  test('a long answer with a link is read as an answer', async () => {
    const id = await session(fixture('en_engineer_match'));
    await chat('Tailor my CV', id);
    const reply = await chat(`1 no, 2 yes: used it at Cargoline to send tracking events, as described on https://example.com/work ${'and we kept it running for the whole team '.repeat(9)}, 3 no`, id);
    assert.ok(pdfLink(reply), reply);
  });

  test('while questions are open, other messages still work and end with a reminder', async () => {
    const id = await session(fixture('en_engineer_match'));
    await chat('Tailor my CV', id);
    assert.match(await chat('I used Kafka at Cargoline', id), /questions are still open[\s\S]*1 no, 2 yes/);
    const shorter = await chat('Make it shorter', id);
    assert.match(shorter, /## Cover letter/);
    assert.match(shorter, /questions are still open/);
    assert.equal((await state(id)).status, 'asking');
  });

  test('a new posting closes the old questions', async () => {
    const id = await session(fixture('en_engineer_match'));
    await chat('Tailor my CV', id);
    assert.equal((await state(id)).status, 'asking');
    await chat(engineerText, id);
    assert.equal(await state(id), null);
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
    assert.match(await chat('Tailor my CV', id), /Have you worked with/);
    assert.ok(pdfLink(await chat('none', id)));
    assert.match(await chat('Tailor my CV', id), /reached today's limit/);
  });
  await sqlRun("DELETE FROM demo_messages WHERE session_id LIKE 'test-%'");
});
