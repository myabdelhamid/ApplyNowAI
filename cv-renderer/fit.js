const { toTex } = require('./template');

const parts = (cv) => [...cv.experience, ...cv.projects];

// Bullet IDs in the order they may go: least relevant first, and the later one when equal.
// A job keeps its last bullet, a project doesn't.
function dropOrder(input) {
  const cv = structuredClone(input);
  const order = [];
  for (;;) {
    const droppable = [...cv.experience.filter((job) => job.bullets.length > 1), ...cv.projects].flatMap((part) => part.bullets);
    if (!droppable.length) return order;
    const worst = droppable.reduce((w, b) => (b.relevance <= w.relevance ? b : w));
    order.push(worst.id);
    for (const part of parts(cv)) part.bullets = part.bullets.filter((b) => b.id !== worst.id);
  }
}

function without(cv, ids, skills) {
  const copy = structuredClone(cv);
  for (const group of copy.skills) group.items = group.items.filter((item) => !skills.includes(item));
  for (const part of parts(copy)) part.bullets = part.bullets.filter((b) => !ids.includes(b.id));
  return copy;
}

// Tries levels 1 to 4, then stays at 4 and drops as little as possible: spare skills first, then bullets (C42 to C44).
// The number to drop is found by halving, so a very long CV still needs few compiles.
async function fitOnePage(cv, compile) {
  const spare = cv.spare_skills ?? [];
  // count: how many entries of [...spare skills, ...bullets] go.
  const attempt = async (level, count, order = []) => {
    const dropped_skills = spare.slice(0, count);
    const dropped = order.slice(0, Math.max(0, count - spare.length));
    const tex = toTex(without(cv, dropped, dropped_skills), level);
    const { pdf, pages } = await compile(tex);
    return { fits: pages === 1, level, dropped, dropped_skills, tex, pdf };
  };
  let result;
  for (const level of [1, 2, 3, 4]) {
    result = await attempt(level, 0);
    if (result.fits) return result;
  }
  const order = dropOrder(cv);
  let enough = spare.length + order.length;
  if (enough) result = await attempt(4, enough, order);
  if (!result.fits) return { ...result, pdf: null };
  let tooFew = 0;
  while (enough - tooFew > 1) {
    const count = Math.floor((tooFew + enough) / 2);
    const next = await attempt(4, count, order);
    if (next.fits) [result, enough] = [next, count];
    else tooFew = count;
  }
  return result;
}

module.exports = { fitOnePage };
