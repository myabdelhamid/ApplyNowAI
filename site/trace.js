// Starts each document's highlight once most of it is on screen.
// Without this script, the highlights run on page load.
const trace = document.querySelector('.trace');
if (trace && 'IntersectionObserver' in window) {
  trace.classList.add('waits');
  const watch = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      target.classList.add('seen');
      watch.unobserve(target);
    }
  }, { threshold: 0.6 });
  trace.querySelectorAll('.sheet').forEach((sheet) => watch.observe(sheet));
}
