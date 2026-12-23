// n8n's official chat widget, pinned to an exact version so a new release can't change the page.
import { createChat } from 'https://cdn.jsdelivr.net/npm/@n8n/chat@2.6.4/dist/chat.bundle.es.js';

// The widget brings each new message into view by scrolling the whole page, which hides most of the chat.
// Scroll only the message list instead: to the first line of a reply, or to the end of the visitor's own
// message, so the typing dots below a long posting stay on screen.
const scrollPage = Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView = function (options) {
  const list = this.closest('#chat .chat-body');
  if (!list) return scrollPage.call(this, options);
  requestAnimationFrame(() => {
    if (this.matches('.chat-message-from-user')) list.scrollTop = list.scrollHeight;
    else list.scrollTop += this.getBoundingClientRect().top - list.getBoundingClientRect().top - 16;
  });
};

createChat({
  webhookUrl: window.APPLYNOW_CHAT_URL,
  target: '#chat',
  mode: 'fullscreen',
  // Every visit starts fresh: the demo keeps no visitor history.
  loadPreviousSession: false,
  showWelcomeScreen: false,
  initialMessages: [
    "Hi, I'm ApplyNow AI. Paste a job posting (the text or a link), and I'll check how well John Doe fits it and ask about what his CV leaves out. From your answers I can make a one-page CV, and a cover letter with interview prep.",
    'The first answer takes about a minute. Answer the questions, or reply "none". Then try "Tailor my CV" or "Write a cover letter".',
  ],
  i18n: {
    en: {
      title: 'ApplyNow AI',
      subtitle: 'Public demo with a fictional candidate',
      footer: '',
      getStarted: 'New conversation',
      inputPlaceholder: 'Paste a job posting…',
    },
  },
});

// The widget's message box has no label of its own, so screen readers would announce an unnamed field.
const labelInput = () => {
  const box = document.querySelector('#chat textarea');
  if (!box) return false;
  box.setAttribute('aria-label', 'Job posting or message');
  // The send button is an icon with no text.
  for (const button of box.closest('div:has(button)')?.querySelectorAll('button:not([aria-label])') ?? []) {
    if (!button.textContent.trim()) button.setAttribute('aria-label', 'Send message');
  }
  return true;
};
if (!labelInput()) {
  const watch = new MutationObserver(() => labelInput() && watch.disconnect());
  watch.observe(document.getElementById('chat'), { childList: true, subtree: true });
}

// A pasted posting can fill the chat, so the visitor's own messages show 6 lines and a "show more" button.
// Replies always stay complete.
const MAX_LINES = 6;
// The bottom of each line of text, from the top of the message. Gaps between paragraphs aren't lines.
const lineBottoms = (text) => {
  const top = text.getBoundingClientRect().top;
  // A new bubble grows into place, so everything measures a bit too small at first.
  const scale = text.getBoundingClientRect().height / text.offsetHeight || 1;
  const bottoms = [];
  const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (nodes.nextNode()) {
    if (!nodes.currentNode.data.trim()) continue;
    range.selectNodeContents(nodes.currentNode);
    for (const line of range.getClientRects()) {
      const bottom = (line.bottom - top) / scale;
      // Bold text or a link in the middle of a line has its own box on that line.
      if (!bottoms.length || bottom > bottoms.at(-1) + line.height / scale / 2) bottoms.push(bottom);
    }
  }
  return bottoms;
};
const shorten = (message) => {
  message.dataset.seen = '';
  const text = message.querySelector('.chat-message-markdown');
  if (!text) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'show-more';
  const show = (short) => {
    message.toggleAttribute('data-short', short);
    button.textContent = short ? '…show more' : 'show less';
    button.setAttribute('aria-expanded', String(!short));
  };
  // Lines wrap differently when the window changes, so a message can start or stop needing the button.
  const update = () => {
    const lines = lineBottoms(text);
    button.hidden = lines.length <= MAX_LINES;
    text.style.setProperty('--cut', button.hidden ? 'none' : `${Math.ceil(lines[MAX_LINES - 1]) + 2}px`);
  };
  button.addEventListener('click', () => {
    show(!message.hasAttribute('data-short'));
    // After "show less", keep the message in view.
    const list = message.closest('.chat-body');
    const above = list.getBoundingClientRect().top + 16 - message.getBoundingClientRect().top;
    if (message.hasAttribute('data-short') && above > 0) list.scrollTop -= above;
  });
  message.append(button);
  show(true);
  update();
  new ResizeObserver(update).observe(text);
};

// The cover letter as an email draft: subject, text and a copy button at the end.
const makeLetterCard = (heading) => {
  heading.dataset.seen = '';
  const card = document.createElement('div');
  card.className = 'letter-card';
  while (heading.nextElementSibling && heading.nextElementSibling.tagName !== 'H2') card.append(heading.nextElementSibling);
  if (!card.children.length) return;
  heading.after(card);
  if (/^Subject:/.test(card.firstElementChild.textContent)) card.firstElementChild.className = 'letter-subject';
  const text = [...card.children].filter((part) => part.className !== 'letter-subject');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'copy-letter';
  button.textContent = 'Copy letter';
  button.setAttribute('aria-live', 'polite');
  let reset;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text.map((part) => part.innerText.trim()).join('\n\n'));
      button.textContent = 'Copied';
    } catch {
      // The browser refused: select the letter, so the visitor can copy it by hand.
      getSelection().setBaseAndExtent(text[0], 0, text.at(-1), text.at(-1).childNodes.length);
      button.textContent = 'Selected, now press Ctrl+C or ⌘C';
    }
    clearTimeout(reset);
    reset = setTimeout(() => { button.textContent = 'Copy letter'; }, 3000);
  });
  card.append(button);
};

// A letter or a CV can take 2 minutes or more. After 30 seconds of dots, a caption says the chat is still working.
// The widget removes the dots when the answer arrives, and the caption goes with them.
const WAIT_BEFORE_TEXT = 30_000;
const addWaitingText = (dots) => {
  dots.dataset.seen = '';
  const text = document.createElement('div');
  text.className = 'waiting-text';
  // Empty at first, so screen readers announce the text when it appears.
  text.setAttribute('role', 'status');
  dots.append(text);
  setTimeout(() => {
    if (!dots.isConnected) return;
    const list = dots.closest('.chat-body');
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    text.textContent = 'Working on it…';
    // Keep the caption on screen, unless the visitor scrolled up to read.
    if (atEnd) list.scrollTop = list.scrollHeight;
  }, WAIT_BEFORE_TEXT);
};

new MutationObserver(() => {
  document.querySelectorAll('.chat-message-from-user:not([data-seen])').forEach(shorten);
  document.querySelectorAll('.chat-message-typing:not([data-seen])').forEach(addWaitingText);
  for (const heading of document.querySelectorAll('.chat-message-from-bot h2:not([data-seen])')) {
    if (heading.textContent.trim() === 'Cover letter') makeLetterCard(heading);
  }
}).observe(document.getElementById('chat'), { childList: true, subtree: true });
