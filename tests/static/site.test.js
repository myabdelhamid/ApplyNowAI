// Offline checks of the website in site/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const site = path.join(__dirname, '..', '..', 'site');
const read = (file) => fs.readFileSync(path.join(site, file), 'utf8');

test('site embeds the pinned chat widget', () => {
  const chat = read('chat.js');
  assert.match(chat, /@n8n\/chat@\d+\.\d+\.\d+\/dist\/chat\.bundle\.es\.js/, 'widget must be pinned to an exact version');
  assert.doesNotMatch(chat, /@n8n\/chat@latest|@n8n\/chat\//, 'unpinned widget URL');
  assert.match(chat, /loadPreviousSession:\s*false/);
  assert.match(read('config.js'), /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app\/webhook\/applypilot-chat\/chat/);
});

test('page loads the config, the chat and the pinned widget styles', () => {
  const html = read('index.html');
  assert.match(html, /<script src="config\.js"><\/script>/);
  assert.match(html, /<script type="module" src="chat\.js"><\/script>/);
  assert.match(html, /@n8n\/chat@\d+\.\d+\.\d+\/dist\/style\.css/);
  assert.match(html, /id="chat"/);
  assert.match(html, /fictional/i, 'visitors must learn the profile is fictional');
});

test('website links to no source code', () => {
  for (const file of ['index.html', 'chat.js', 'config.js']) {
    assert.doesNotMatch(read(file), /github\.com|gitlab\.com|source code|read the code/i, file);
  }
});
