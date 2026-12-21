// n8n's official chat widget, pinned to an exact version so a new release can't change the page.
import { createChat } from 'https://cdn.jsdelivr.net/npm/@n8n/chat@2.6.4/dist/chat.bundle.es.js';

createChat({
  webhookUrl: window.APPLYNOW_CHAT_URL,
  target: '#chat',
  mode: 'fullscreen',
  // Every visit starts fresh: the demo keeps no visitor history.
  loadPreviousSession: false,
  showWelcomeScreen: false,
  initialMessages: [
    "Hi, I'm ApplyNow AI. Paste a job posting (the text or a link), and I'll check how well John Doe fits it, write a cover letter and prepare interview questions.",
    'A full run takes about 2 minutes. Then try "Make it shorter" or "Write it in German".',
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
