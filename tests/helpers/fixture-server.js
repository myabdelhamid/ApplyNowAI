// Serves test pages to n8n, which reaches the host through host.docker.internal.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const posting = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'postings', 'en_engineer.txt'), 'utf8');

const pages = {
  '/ok': [200, `<html><head><style>body{}</style><script>var x=1;</script></head><body><h1>Jobs</h1><pre>${posting}</pre></body></html>`],
  '/403': [403, '<html><body>Forbidden</body></html>'],
  '/js-only': [200, '<html><body><div id="root"></div><script src="/app.js"></script>Loading...</body></html>'],
};

function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const [status, body] = pages[req.url] ?? [404, 'not found'];
    res.writeHead(status, { 'content-type': 'text/html' });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, '0.0.0.0', () => {
      const { port } = server.address();
      resolve({
        url: (page) => `http://host.docker.internal:${port}${page}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

module.exports = { startFixtureServer };
