---
version: alpha
name: Notion Analysis
source: https://getdesign.md/notion/design-md
description: A warm, paper-calm productivity system built on an off-white canvas, near-black Inter type, and a single confident blue, punctuated by a playful multi-color sticker palette that does the personality work while the chrome stays quiet.

colors:
  primary: "#0075de"
  primary-active: "#005bab"
  secondary: "#213183"
  on-primary: "#ffffff"
  canvas: "#ffffff"
  canvas-soft: "#f6f5f4"
  surface: "#ffffff"
  ink: "#000000"
  ink-secondary: "#31302e"
  ink-muted: "#615d59"
  ink-faint: "#a39e98"
  hairline: "#e6e6e6"
  accent-sky: "#62aef0"
  accent-purple: "#d6b6f6"
  accent-purple-deep: "#391c57"
  accent-pink: "#ff64c8"
  accent-orange: "#dd5b00"
  accent-orange-deep: "#793400"
  accent-teal: "#2a9d99"
  accent-green: "#1aae39"
  accent-brown: "#523410"

typography:
  display-1: { fontFamily: Inter, fontSize: 64px, fontWeight: 700, lineHeight: 1.0, letterSpacing: -2.125px }
  display-2: { fontFamily: Inter, fontSize: 54px, fontWeight: 700, lineHeight: 1.04, letterSpacing: -1.875px }
  heading-1: { fontFamily: Inter, fontSize: 40px, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1px }
  heading-2: { fontFamily: Inter, fontSize: 26px, fontWeight: 700, lineHeight: 1.23, letterSpacing: -0.625px }
  heading-3: { fontFamily: Inter, fontSize: 22px, fontWeight: 700, lineHeight: 1.27, letterSpacing: -0.25px }
  title:     { fontFamily: Inter, fontSize: 20px, fontWeight: 600, lineHeight: 1.4, letterSpacing: -0.125px }
  body-md:   { fontFamily: Inter, fontSize: 16px, fontWeight: 400, lineHeight: 1.5, letterSpacing: 0 }
  body-sm:   { fontFamily: Inter, fontSize: 15px, fontWeight: 400, lineHeight: 1.33, letterSpacing: 0 }
  button:    { fontFamily: Inter, fontSize: 16px, fontWeight: 500, lineHeight: 1.5, letterSpacing: 0 }
  caption:   { fontFamily: Inter, fontSize: 14px, fontWeight: 400, lineHeight: 1.43, letterSpacing: 0 }
  eyebrow:   { fontFamily: Inter, fontSize: 12px, fontWeight: 600, lineHeight: 1.33, letterSpacing: 0.125px }

rounded: { xs: 4px, sm: 5px, md: 8px, lg: 12px, xl: 16px, full: 9999px }
spacing: { xxs: 4px, xs: 8px, sm: 12px, md: 16px, lg: 24px, xl: 28px, xxl: 32px }

shadows:
  level-1: "rgba(0,0,0,0.01) 0 0.175px 1.041px, rgba(0,0,0,0.02) 0 0.8px 2.925px, rgba(0,0,0,0.027) 0 2.025px 7.847px, rgba(0,0,0,0.04) 0 4px 18px"
  level-2: "level-1 plus rgba(0,0,0,0.05) 0 23px 52px"

components:
  nav-bar:          { backgroundColor: canvas, textColor: ink, typography: body-sm, padding: 16px }
  button-primary:   { backgroundColor: primary, textColor: on-primary, typography: button, rounded: full, pressed: primary-active }
  button-secondary: { backgroundColor: surface, textColor: ink, typography: button, rounded: full, shadow: level-1 }
  button-utility:   { backgroundColor: surface, textColor: ink, rounded: md, padding: 4px 14px, border: 1px hairline }
  badge-pill:       { backgroundColor: surface, textColor: primary, typography: eyebrow, rounded: full, padding: 4px 8px }
  feature-card:     { backgroundColor: surface, textColor: ink, rounded: lg, padding: 24px, border: 1px hairline }
  text-input:       { backgroundColor: surface, rounded: xs, padding: 6px, border: "1px #dddddd" }
  hero-band:        { backgroundColor: secondary, textColor: on-primary, typography: display-1 }
  footer:           { backgroundColor: canvas-soft, textColor: ink-secondary, typography: caption, padding: 32px }
---

## Overview

A warm, paper-soft off-white canvas (`canvas-soft`, #f6f5f4) with white cards, near-black Inter type set heavy and tightly tracked, and exactly one structural colour: Notion blue (`primary`, #0075de) for the main call to action, inline links and focus. A decorative sticker palette (purple, pink, orange, teal, green, sky) adds personality in small marks only. One deep indigo "night" band (`secondary`) inverts the hero; everything else is daylight.

## Do
- Reserve `primary` for the main action, inline links and focus.
- Keep pages on `canvas-soft`; use white `surface` for cards and fields.
- Use the sticker palette only for small decorative marks, never for actions or layout.
- Headlines at weight 700 with the negative tracking above; body at 400, line-height 1.5.
- Pill (`full`) marketing buttons, 8px (`md`) utility buttons, 12px (`lg`) cards, 4px (`xs`) inputs.
- Elevation through hairlines and the layered `level-1` shadow, never hard drop shadows.
- Only one indigo `secondary` band per page.

## Don't
- Paint a button or structural fill in a sticker colour.
- Add a second structural accent next to `primary`.
- Put pill radii on form fields.

## ApplyNow AI notes
- Font: NotionInter is proprietary; the site embeds open **Inter** (variable, Latin) in `site/font.css`.
- The highlighter (evidence that holds) uses a light `accent-purple` tint, and the red pen (what doesn't hold) uses `accent-orange`. They mark content, not actions, so they stay inside the sticker rule.
- The hero (`.opening`) is the single indigo night band.
