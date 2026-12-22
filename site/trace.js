// Starts each document's highlight once most of it is on screen, so phone visitors see it too.
// Without this script, the highlights run on page load.
const trace = document.querySelector('.trace');
if (trace && 'IntersectionObserver' in window) {
  trace.classList.add('waits');
  let first = true;
  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      // Documents on screen from the start keep their place in the sequence. Later ones start right away.
      target.classList.add('seen');
      if (!first) target.classList.add('late');
      watch.unobserve(target);
    }
    first = false;
  }, { threshold: 0.6 });
  trace.querySelectorAll('.sheet').forEach((sheet) => watch.observe(sheet));
}
