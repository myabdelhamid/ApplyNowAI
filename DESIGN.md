---
version: 1
name: ApplyNow AI, the application folder
description: A job application on a desk. A green card folder, white paper, a yellow highlighter for what the CV proves and a red pen for what it doesn't.

colors:
  folder: "#1d5c48"
  folder-deep: "#164838"
  desk: "#dde6e0"
  paper: "#ffffff"
  ink: "#16211c"
  muted: "#46564e"
  line: "#c3cfc8"
  marker: "#ffe45c"
  pen: "#b02a18"
  on-folder: "#ffffff"
  on-folder-muted: "#d3e3da"

typography:
  family: Familjen Grotesk (variable, 400 to 700, OFL)
  h1: { fontSize: "40 to 66px", fontWeight: 700, lineHeight: 0.98, letterSpacing: -0.03em }
  h2: { fontSize: "32 to 52px", fontWeight: 700, lineHeight: 1.04, letterSpacing: -0.022em }
  h3: { fontSize: 20px, fontWeight: 700, lineHeight: 1.25 }
  body: { fontSize: 18px, fontWeight: 400, lineHeight: 1.5 }
  small: { fontSize: 16px, fontWeight: 400, lineHeight: 1.5 }

rounded: { paper: 0, control: 6px, message: 20px, message-field: 22px }
---

## Who it is for

Job seekers. The page says: one job posting becomes a complete application. It follows one real test run with John Doe, from the posting to the finished documents, and then offers the demo.

## Rules

- The folder in the opening is the one bold element. Its cover links to the four documents. Keep everything else quiet.
- Yellow means "the CV proves this" or "this line is new". Red means "not in the CV". Never use them for decoration or buttons.
- Green is for the folder, buttons and links.
- Paper has square corners and a flat shadow. Only controls and chat messages are rounded.
- Paper is for real documents. Plain text sits directly on the desk, not in a card.
- One typeface. No serif, no monospace labels, no capitals for labels, no gradients.
- Show real output only. The CV is the app's own PDF. If an example changes, take all of them from the same run.
- Say what the demo can't do next to the button that starts it.

## Motion

Weighted for a landing page: polish first, then delight.

- **Papers rise from the folder,** once, on load: 760ms, `cubic-bezier(.22, 1, .36, 1)`, 90ms apart. Then the highlighter marks the new CV line.
- **The highlighter** in the letter section runs through the CV first, then the letter, when each is on screen.
- **Presses** scale to 0.97 (0.98 for the wide buttons next to the chat) in 160ms. Hover colours apply only to devices with a mouse.
- **In the chat,** replies slide in over 220ms, and the visitor's messages and the typing dots grow out of their tail. The dots pulse in place. After 30 seconds, "Working on it…" fades in below them.
- No motion for the answer options or for sections that scroll into view.
- With reduced motion, everything shows its final state at once.

## Contrast (WCAG AA, checked)

| Text | Background | Ratio |
|---|---|---|
| ink | desk | 12.98 |
| muted | desk | 6.10 |
| muted | paper | 7.77 |
| white | folder | 7.85 |
| on-folder-muted | folder | 5.89 |
| ink | marker | 13.01 |
| pen | desk | 5.16 |

## What the AI must show

| Question | Answer |
|---|---|
| Uncertainty | The reply shows gaps and warnings. The page never promises that every letter is perfect. |
| Source of claims | Each requirement shows the CV line behind it. |
| Stopping a run | **Open:** the chat has no stop button, and a letter takes 1 to 2 minutes. |
| Human check | The visitor reads and sends the documents. The app sends nothing to an employer. |
| Failure | **Open:** a server that is asleep, a daily limit and a failed run don't each have their own look in the chat. |
| Data use | "Don't paste personal data" is next to the chat. "Good to know" names Gemini and Tavily, and says that conversations and CV files are stored. |
| Undo | The original CV never changes. |

## Before publishing

The page presents the tailored CV as part of the demo. Publish it only when the public demo can make the PDF. The Cloud Run setup includes the PDF service, so deploy it and test a PDF link first.
