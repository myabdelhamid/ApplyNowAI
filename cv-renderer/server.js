// POST /render: CV data in, a one-page PDF out. GET /health: 200 once it can answer.
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { fitOnePage } = require('./fit');

const MAX_BODY = 100 * 1024;
const TIME_LIMIT_MS = 20_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    // Keep reading without storing, so the caller still gets the answer.
    if (size <= MAX_BODY) parts.push(part);
  }
  if (size > MAX_BODY) throw new HttpError(413, 'The CV is larger than 100 KB.');
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new HttpError(400, 'The request is not valid JSON.');
  }
}

function checkCv(cv) {
  const lists = ['contact', 'experience', 'projects', 'skills', 'education', 'certifications', 'languages'];
  const missing = lists.filter((key) => !Array.isArray(cv?.[key]));
  if (typeof cv?.name !== 'string' || !cv.name.trim()) missing.unshift('name');
  if (missing.length) throw new HttpError(400, `Missing from the CV: ${missing.join(', ')}.`);
  if (![...cv.experience, ...cv.projects].every((part) => Array.isArray(part?.bullets)) || !cv.skills.every((s) => Array.isArray(s?.items))) {
    throw new HttpError(400, 'Every job and project needs bullets, and every skill group needs items.');
  }
}

async function render(cv) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-'));
  const options = { cwd: dir, signal: AbortSignal.timeout(TIME_LIMIT_MS), killSignal: 'SIGKILL', maxBuffer: 5e6 };
  try {
    const compile = async (tex) => {
      await fs.writeFile(path.join(dir, 'cv.tex'), tex);
      await execFile('tectonic', ['--untrusted', '--only-cached', '--chatter', 'minimal', 'cv.tex'], options);
      const { stdout } = await execFile('pdfinfo', ['cv.pdf'], options);
      return { pdf: await fs.readFile(path.join(dir, 'cv.pdf')), pages: Number(stdout.match(/^Pages:\s+(\d+)/m)[1]) };
    };
    const { pdf, ...result } = await fitOnePage(cv, compile);
    let text = '';
    if (pdf) {
      // cv.pdf holds the last try, which isn't always the one that is returned.
      await fs.writeFile(path.join(dir, 'final.pdf'), pdf);
      text = (await execFile('pdftotext', ['final.pdf', '-'], options)).stdout;
    }
    return { ...result, pages: pdf ? 1 : null, pdf_base64: pdf ? pdf.toString('base64') : null, text };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const server = http.createServer(async (req, res) => {
  const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true });
    if (req.method !== 'POST' || req.url !== '/render') throw new HttpError(404, 'Not found.');
    const cv = await readBody(req);
    checkCv(cv);
    return send(200, await render(cv));
  } catch (error) {
    if (error instanceof HttpError) return send(error.status, { error: error.message });
    // The CV is personal, so only the reason is logged.
    console.error('render failed:', error.name, String(error.stderr ?? error.message).slice(0, 500));
    return send(500, { error: error.name === 'AbortError' ? 'Making the PDF took too long.' : 'The PDF could not be made.' });
  }
});

server.listen(8080);
process.on('SIGTERM', () => server.close(() => process.exit(0)));
