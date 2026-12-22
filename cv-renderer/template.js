// CV data to LaTeX. Every layout value is fixed here, and numbers like C29 are items of the CV checklist.

// C29 to C35, from the first try (1) to the tightest (4). Sizes in pt, margins in inches.
const LEVELS = {
  1: { margin: 0.75, body: 11, lines: 1.15, beforeHeading: 12, afterHeading: 4, jobGap: 8, bulletGap: 3 },
  2: { margin: 0.7, body: 10.5, lines: 1.1, beforeHeading: 10, afterHeading: 4, jobGap: 6, bulletGap: 2 },
  3: { margin: 0.6, body: 10.5, lines: 1.08, beforeHeading: 8, afterHeading: 3, jobGap: 5, bulletGap: 1.5 },
  4: { margin: 0.5, body: 10, lines: 1.05, beforeHeading: 6, afterHeading: 3, jobGap: 4, bulletGap: 1 },
};

const SPECIAL = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '#': '\\#', $: '\\$', '%': '\\%', '&': '\\&', _: '\\_',
  '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
};
// Split accents are joined, and invisible and control characters removed: the PDF text would lose them.
const clean = (text) => String(text ?? '').normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').replace(/\p{Cc}/gu, '');
// One pass, so the braces of a replacement are never escaped again.
const escapeTex = (text) => clean(text).trim().replace(/[\\{}#$%&_~^]/g, (c) => SPECIAL[c]);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NOW_WORDS = /^(present|today|now|current|heute|aktuell)$/i;

// { month: 0-11, year } or null when the text isn't a month and a year.
function parseDate(text) {
  const t = String(text ?? '').trim();
  let m = t.match(/^(\d{1,2})[./-](\d{4})$/);
  if (m && m[1] >= 1 && m[1] <= 12) return { month: m[1] - 1, year: Number(m[2]) };
  m = t.match(/^(\d{4})-(\d{2})$/);
  if (m && m[2] >= 1 && m[2] <= 12) return { month: m[2] - 1, year: Number(m[1]) };
  m = t.match(/^([a-z]{3,9})\.?,? (\d{4})$/i);
  const word = m?.[1].toLowerCase();
  const month = m ? MONTHS.findIndex((name) => name.toLowerCase() === word || name.slice(0, 3).toLowerCase() === word || (word === 'sept' && name === 'September')) : -1;
  return month >= 0 ? { month, year: Number(m[2]) } : null;
}

function formatDate(text) {
  if (/^present$/i.test(String(text ?? '').trim())) return 'present';
  const d = parseDate(text);
  return d ? `${MONTHS[d.month]} ${d.year}` : text;
}

// Months worked, or null when a date can't be read.
function monthsWorked(jobs, now) {
  let total = 0;
  for (const job of jobs) {
    const start = parseDate(job.start);
    const end = NOW_WORDS.test(String(job.end ?? '').trim()) ? { month: now.getUTCMonth(), year: now.getUTCFullYear() } : parseDate(job.end);
    if (!start || !end) return null;
    total += (end.year - start.year) * 12 + end.month - start.month + 1;
  }
  return total;
}

// The {} stops LaTeX from reading a bullet's own [brackets] as an option.
const bullets = (list) => (list.length ? ['\\begin{itemize}', ...list.map((b) => `\\item{}${escapeTex(b.text)}`), '\\end{itemize}'] : []);
const lines = (list) => list.map((text) => `${escapeTex(text)}\\par`);

function toTex(cv, level, now = new Date()) {
  const L = LEVELS[level];
  const entry = (title, details, dates, list) => [
    `\\textbf{${escapeTex(title)}}${details.filter(Boolean).map((d) => `, ${escapeTex(d)}`).join('')}${dates ? `\\hfill ${dates}` : ''}\\par`,
    ...bullets(list),
  ];
  const separate = (entries) => entries.flatMap((e, i) => (i ? ['\\jobgap', ...e] : e));

  const summary = ['Summary', cv.summary ? lines([cv.summary]) : []];
  const experience = ['Experience', separate(cv.experience.map((job) => entry(job.title, [job.employer, job.location],
    [job.start, job.end].filter(Boolean).map((d) => escapeTex(formatDate(d))).join(' – '), job.bullets)))];
  const projects = ['Projects', separate(cv.projects.filter((p) => p.bullets.length).map((p) => entry(p.name, [p.context], '', p.bullets)))];
  const skills = ['Skills', cv.skills.filter((s) => s.items.length).map((s) => `${s.group ? `\\textbf{${escapeTex(s.group)}:} ` : ''}${s.items.map(escapeTex).join(', ')}\\par`)];
  const education = ['Education', lines(cv.education)];

  const months = monthsWorked(cv.experience, now);
  const main = months !== null && months < 12
    ? [education, experience, projects, skills]
    : [experience, projects, skills, education];
  const sections = [summary, ...main, ['Certifications', lines(cv.certifications)], ['Languages', cv.languages.length ? lines([cv.languages.join(', ')]) : []]];

  return [
    '\\documentclass[10pt]{article}',
    `\\usepackage[a4paper,margin=${L.margin}in]{geometry}`,
    '\\usepackage{fontspec}',
    // Without this reset, fontspec turns "--" and straight quotes into other characters.
    '\\defaultfontfeatures[\\rmfamily]{}',
    '\\setmainfont{texgyreheros}[Extension=.otf, UprightFont=*-regular, BoldFont=*-bold, Ligatures=NoCommon]',
    '\\usepackage{enumitem}',
    '\\usepackage{titlesec}',
    '\\pagestyle{empty}',
    '\\setlength{\\parindent}{0pt}',
    '\\setlength{\\parskip}{0pt}',
    // Whole words only, so a PDF reader never finds half a keyword.
    '\\hyphenpenalty=10000',
    '\\exhyphenpenalty=10000',
    '\\titleformat{\\section}{\\bfseries\\fontsize{12}{14.4}\\selectfont}{}{0pt}{}[\\vspace{1pt}\\titlerule]',
    `\\titlespacing*{\\section}{0pt}{${L.beforeHeading}pt}{${L.afterHeading}pt}`,
    `\\newcommand{\\jobgap}{\\vspace{${L.jobGap}pt}}`,
    `\\setlist[itemize]{label=•,leftmargin=1.2em,topsep=2pt,partopsep=0pt,parsep=0pt,itemsep=${L.bulletGap}pt}`,
    `\\linespread{${L.lines}}`,
    '\\begin{document}',
    '\\raggedright',
    `\\fontsize{${L.body}}{${Number((L.body * 1.2).toFixed(2))}}\\selectfont`,
    `{\\fontsize{18}{21.6}\\selectfont\\bfseries ${escapeTex(cv.name)}\\par}`,
    ...lines([cv.headline, cv.contact.join(' | ')].filter(Boolean)),
    ...sections.filter(([, body]) => body.length).flatMap(([name, body]) => [`\\section{${name}}`, ...body]),
    '\\end{document}',
    '',
  ].join('\n');
}

module.exports = { escapeTex, toTex };
