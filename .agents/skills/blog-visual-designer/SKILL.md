---
name: blog-visual-designer
description: Editorial structure guidance for GUIA DE NEGOCIOS blog posts. Covers how to make a long article scannable using markdown only — tables, step lists, definition lists and one callout — inside the site's flat editorial design system.
---

# Blog Visual & Editorial Structure Skill

This skill governs how a GUIA DE NEGOCIOS article is made scannable **without writing any HTML**. The site's design system owns every pixel of styling; the article body is markdown.

## 0. Output contract (non-negotiable)

- **Markdown only.** No `<div>`, `<span>`, `<table>` tags, `<section>`, `<figure>`, `<svg>`, no `style=""`, no `class=""`, no Tailwind utility classes.
- **No ASCII art and no code fences.** A fence renders as monospace typewriter art inside a blog post.
- **No `<h1>` in the body.** The page hero renders the only `<h1>`; a markdown `# Title` prints the title a second time.
- **No emojis.** No hex codes or colour classes in prose — articles contain no colour.
- **No images in the body except the two image slots** the generator emits (`IMG_SLOT_1`, `IMG_SLOT_2`).

Why this is blunt: an earlier version of this skill handed the model ready-made Tailwind cards, pills, `shadow-sm` blocks and inline SVG examples as "infographic archetypes". The model copied the examples exactly, and 119 of those blocks had to be rewritten by hand out of all 12 published posts. **The example is the instruction.**

## 1. Philosophy

- No paragraph longer than 2-3 sentences.
- Every H2 opens with a 1-2 sentence direct answer to its own heading, then goes deeper.
- Every H2 must carry a fact that appears nowhere else: a number, a deadline, a form name, or a worked example.

## 2. The only visual forms allowed

| Form | Use it for | Notes |
| :--- | :--- | :--- |
| Comparison table | options, eligibility, X vs Y | markdown pipe table, `\| :--- \|` alignment row |
| Data table | real cited figures | put "Fuente: <organización> — <URL>" in the row or right below |
| Step list | a process | `1. **Verb-first lead:**` then 2 sentences |
| Definition list | a set of terms | `- **Término:** una línea` |
| Callout blockquote | the single biggest warning in the article | `> **Atención:** …` — **one per article, maximum** |
| Horizontal rule | after the opening hook | `---`, once |

Nothing else. No metric cards, no progress bars, no timelines, no decision matrices drawn with characters, no colour chips.

## 3. Pacing rules

1. At most one visual element per H2 section.
2. Never two consecutive H2 sections that each contain a table.
3. Never place a table immediately before or after an image — write 1-2 paragraphs between them.
4. Vary the **type** across the article, and vary the **depth** (do not always put the first table right after the second H2).

## 4. Images

Bodies carry exactly two stock photos via the `IMG_SLOT_1` / `IMG_SLOT_2` tokens, each with alt text written in the article's own language. Pexels and Unsplash keys live in Firestore `settings/admin` (Admin → Settings), never in code. Never paste an English alt string into a Spanish body.

## 5. Sources

Every article ends with exactly one official-sources section as its last H2, with at least 3 verifiable links (`irs.gov`, `sba.gov`, `sos.tn.gov`, `tn.gov`, `uscis.gov`, `dnb.com`, or a real `.edu`). Cite a source next to the figure it supports, and never attribute a figure to an agency unless that agency published it.

No invented statistics, no success/conversion/survival rates for Guia Negocios or its clients — there is no verified outcome data.

## 6. Length

2,000-3,500 words **per language version** (a bilingual post is 4,000-7,000). Depth comes from specifics, never from padding.

## 7. Anti-patterns (rejected on sight)

- Indented card rows behind a left border with numbered circles — permanently banned.
- Any hand-written Tailwind: `rounded-2xl`, `shadow-sm`, `text-xs`, `bg-slate-50`, `bg-white/5`, `bg-[#...]`, `bg-gradient-to-*`.
- Inline `<svg>` icons.
- `+---+` boxes or `│ ├─►` flow diagrams, inside a fence or outside it.
- Repeating the article title as the first line of the body.
