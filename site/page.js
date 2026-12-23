// The CV excerpt follows John's answer about Kafka.
const excerpt = document.querySelector('.excerpt');
const showAnswer = () => {
  const answer = document.querySelector('input[name="kafka"]:checked').value;
  for (const part of excerpt.querySelectorAll('[data-when]')) part.hidden = !part.dataset.when.split(' ').includes(answer);
};
document.querySelectorAll('input[name="kafka"]').forEach((input) => input.addEventListener('change', showAnswer));
// A browser can restore an earlier choice after a reload.
showAnswer();

// The buttons next to the chat fill in a message. Sending it stays the visitor's decision.
const SAMPLE_POSTING = "Backend Engineer (Python) — Northwind Logistics\n\nNorthwind Logistics builds route-planning software for regional delivery fleets. Our platform team in Rotterdam is hiring a mid-level Backend Engineer.\n\nWhat you will do\n- Build and maintain REST APIs for our dispatch platform\n- Design PostgreSQL schemas and optimise slow queries\n- Run services on Kubernetes with the platform team\n\nRequirements\n- 3+ years of professional Python experience (required)\n- Strong SQL skills, ideally PostgreSQL (required)\n- Experience designing REST APIs (required)\n- Must have hands-on experience running services on Kubernetes\n\nNice to have\n- Experience with Kafka is a plus\n- Familiarity with Terraform is nice to have\n\nLocation: Rotterdam, hybrid (2 days in office). Apply with your CV and a short cover letter.";
const filled = document.querySelector('.filled');
document.querySelectorAll('[data-fill]').forEach((button) => button.addEventListener('click', () => {
  const box = document.querySelector('#chat textarea');
  if (!box || box.disabled) {
    filled.textContent = box ? 'Wait for the answer first.' : 'The chat hasn’t loaded. Reload the page.';
    return;
  }
  box.value = button.dataset.fill === 'posting' ? SAMPLE_POSTING : button.dataset.fill;
  // The widget only notices text that arrives with an input event.
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.focus();
  filled.textContent = 'Filled in. Press send in the chat.';
}));
