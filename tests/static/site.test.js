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

test('new chat messages scroll the chat, not the page', () => {
  const chat = read('chat.js');
  assert.ok(chat.includes('Element.prototype.scrollIntoView ='), 'the widget scrolls the whole page on its own');
  assert.ok(chat.indexOf('Element.prototype.scrollIntoView =') < chat.indexOf('createChat({'), 'must be set before the widget starts');
});

test('chat motion respects reduced motion', () => {
  const css = read('site.css');
  const block = (query) => [...css.matchAll(new RegExp(`@media \\(prefers-reduced-motion: ${query}\\) \\{\\n([\\s\\S]*?)\\n\\}`, 'g'))].map((m) => m[1]).join('\n');
  assert.match(block('reduce'), /#chat \.chat-message-typing-circle \{ animation: none; \}/, 'the typing dots loop for minutes');
  assert.match(block('no-preference'), /#chat \.chat-message \{ animation: arrive/);
});

test('each highlight waits until its document is on screen', () => {
  assert.match(read('index.html'), /<script src="trace\.js"><\/script>/);
  assert.match(read('trace.js'), /IntersectionObserver/);
  // Without the script nothing may stay paused, so only the class it adds can pause a highlight.
  assert.match(read('site.css'), /\.trace\.waits \.sheet:not\(\.seen\) mark \{ animation-play-state: paused; \}/);
});

test('a long posting leaves room for the conversation', () => {
  const css = read('site.css');
  assert.match(css, /--chat--textarea--max-height: 160px;/, 'the box may not fill the chat');
  // The widget keeps the old height until the reply arrives, or for good after a click on send.
  assert.match(css, /#chat textarea:placeholder-shown \{ height: var\(--chat--textarea--height\) !important; \}/);
  assert.match(read('chat.js'), /chat-message-from-user/, 'after sending, the typing dots must be on screen');
});

test('only the visitor\'s own messages are shortened, after 6 lines', () => {
  const css = read('site.css');
  assert.match(css, /\.chat-message-from-user\[data-short\] \.chat-message-markdown \{\n  max-height: var\(--cut\);/);
  assert.doesNotMatch(css, /from-bot\[data-short\]/);
  const chat = read('chat.js');
  assert.match(chat, /querySelectorAll\('\.chat-message-from-user:not\(\[data-seen\]\)'\)/);
  assert.match(chat, /MAX_LINES = 6;/);
  assert.match(chat, /…show more/);
  assert.match(chat, /aria-expanded/);
});

test('the cover letter is an email card with a copy button at the end', () => {
  const chat = read('chat.js');
  assert.match(chat, /textContent\.trim\(\) === 'Cover letter'/);
  assert.match(chat, /navigator\.clipboard\.writeText/);
  assert.match(chat, /'Copy letter'/);
  assert.match(read('site.css'), /\.letter-card \{/);
});

test('the message box is centred next to the send button', () => {
  // 34px button + 2 x 4px margin = 42px, the height of the box with one line.
  const css = read('site.css');
  assert.match(css, /--chat--textarea--height: 42px;/);
  assert.match(css, /#chat \.chat-inputs textarea \{ padding: 9\.75px /);
  assert.match(css, /#chat \.chat-input-send-button \{\n  width: 34px;\n  height: 34px;\n  margin: 4px;/);
});

test('the chat has no header of its own', () => {
  // The page already says the name and that John is fictional.
  assert.match(read('site.css'), /#chat \.chat-header \{ display: none; \}/);
  // Without a header, messages pushed to the bottom would leave the top of the chat empty.
  assert.match(read('site.css'), /#chat \.chat-messages-list \{ margin-top: 0; \}/);
});

test('the chat looks like a messaging app', () => {
  const css = read('site.css');
  // Bubbles hug their text, the visitor's on the right, with a tail on the last one of a group.
  // The widget only takes a plain colour in its variable; a gradient there leaves the bubble see-through.
  assert.match(css, /--chat--message--user--background: #1d5c48;/);
  assert.match(css, /#chat \.chat-message-from-user \{[^}]*background-image: linear-gradient\(/);
  assert.match(css, /\.chat-message-from-user:not\(:has\(\+ \.chat-message-from-user\)\)::after/);
  assert.match(css, /\.chat-message-from-bot:not\(:has\(\+ \.chat-message-from-bot\)\)::after/);
  // The dots pulse in place instead of jumping.
  assert.match(css, /#chat \.chat-message-typing-circle \{[^}]*animation: typing 1\.4s/);
  assert.match(css, /@keyframes typing \{[^@]*opacity/);
  assert.doesNotMatch(css.match(/@keyframes typing \{.*\}/)[0], /translate/);
});

test('lines are measured at full size, even while the bubble is still growing', () => {
  assert.match(read('chat.js'), /const scale = text\.getBoundingClientRect\(\)\.height \/ text\.offsetHeight \|\| 1;/);
});

test('"Working on it…" appears below the dots only after 30 seconds', () => {
  const chat = read('chat.js');
  assert.match(chat, /WAIT_BEFORE_TEXT = 30_000;/);
  assert.match(chat, /setTimeout\(\(\) => \{.*'Working on it…'.*\}, WAIT_BEFORE_TEXT\);/s);
  assert.match(chat, /setAttribute\('role', 'status'\)/);
  // No other place may show it earlier.
  assert.doesNotMatch(read('site.css'), /Working on it/);
  assert.match(read('site.css'), /#chat \.waiting-text \{/);
});

test('every id that the page links to exists', () => {
  const html = read('index.html');
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('the local files that the page uses exist', () => {
  for (const [, file] of read('index.html').matchAll(/(?:src|href)="([\w-]+\.\w+)"/g)) assert.ok(fs.existsSync(path.join(site, file)), file);
});

test('the sample button fills in the test posting and never sends it', () => {
  const page = read('page.js');
  const posting = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'postings', 'en_engineer.txt'), 'utf8').trim();
  assert.ok(page.includes(JSON.stringify(posting)));
  assert.doesNotMatch(page, /\.submit\(|send-button/);
});

test('the page says that visitors can\'t use their own CV yet', () => {
  assert.match(read('index.html'), /Can I use my own CV\?<\/dt><dd>Not in this demo/);
});
