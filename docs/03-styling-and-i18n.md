# Design Tokens, Styling & Internationalization — Guia Negocios

## 1. Design System & Tokens

Guia Negocios uses a custom Tailwind CSS v4 design system configured in [src/styles/global.css](file:///home/wicked/Projects/Guia%20Negocios/src/styles/global.css).

**This section is the authority.** Any new page, blog post, landing page or service guide must follow it. If a change contradicts this document, fix the change or update this document in the same commit — never leave them disagreeing.

### Colour Palette

| Token | Hex | Classes | Use |
| :--- | :--- | :--- | :--- |
| **Brand Primary** | `#1B4E2B` | `bg-brand-primary`, `text-brand-primary` | Primary actions, eyebrows on light, hover fill on tiles |
| **Brand Accent** | `#F0C850` | `bg-brand-accent`, `text-brand-accent` | Gold rule, eyebrows **on dark only**, hover accent text |
| **Brand Dark** | `#1A2E35` | `bg-brand-dark`, `text-brand-dark` | Dark bands, headings on light |
| **Brand Gray** | `#1E2A2F` | `bg-brand-gray` | Rarely used; prefer `brand-dark` |
| **Brand Light** | `#F2F7F4` | `bg-brand-light` | Tile surface |
| **Accent Emerald**| `#10B981` | `bg-emerald-600` | Success toasts only |
| **Accent Amber** | `#F59E0B` | `bg-amber-500` | Warning/pending statuses (admin) |

### ⛔ Retired — do not reintroduce

Each of these was removed during the 2026-11 redesign. Reappearing in **new** work is a regression.

| Retired | Why | Replacement |
| :--- | :--- | :--- |
| Glassmorphism (`bg-white/10 backdrop-blur-md … shadow-xl`) | Made text illegible over photos at 1.5:1 | Solid `bg-brand-dark`, or `bg-brand-light` tile |
| Pill **badges** (`rounded-full` chips for labels/tags) | Read as buttons, mixed radii with real buttons | Small-caps eyebrow (§1.3) |
| Card shadows + hover lift (`shadow-sm hover:shadow-xl hover:-translate-y-1`) | Noise; six stacked surfaces per screen | Flat tile, colour-only hover (§1.4) |
| `rounded-3xl` content cards | Competed with the button radius | Radius 0, or `rounded-[2.5rem]` for tier cards only |
| Centred heroes with gradient washes | Fought the left-aligned editorial rhythm | Left-aligned hero, solid background (§1.2) |
| Gold (`text-brand-accent`) on light backgrounds | 1.61:1 — unreadable | Gold on `brand-dark` only; on light use `brand-primary` |

**Three intentional survivors.** Do not "fix" these:

1. The four **service tier cards** on `/services` keep `rounded-[2.5rem]` + `shadow-sm hover:shadow-xl hover:-translate-y-1.5` plus the raised featured card — the client asked for that surface back explicitly. The CTAs inside them are still pills, and the `MÁS POPULAR` / `MOST POPULAR` flag on the featured card is a `rounded-full … shadow-md` pill.
2. `drop-shadow-xl` on the decorative logo in the closing CTA of `/`, `/about`, `/services` and `/contact`. That is an image shadow, not a card shadow.
3. `drop-shadow-md` on the `<h1>` of blog posts (`blog/[slug].astro`, `blog/view.astro`, both locales). It lifts white type off the hero photo.

**Everything else is migrated.** The six service guide pages and both FAQ pages were also converted on 2026-11-05.

Verify with:

```bash
grep -rn 'rounded-\(sm\|md\|lg\|xl\|2xl\|3xl\)\|shadow-\(sm\|md\|lg\|xl\)' \
  src/pages src/components | grep -v admin
```

Every hit it returns should fall into one of these rows:

| Where | What | Why it is allowed |
| :--- | :--- | :--- |
| `services.astro` tier cards, both locales | `shadow-sm` + `hover:shadow-xl` (the card's `rounded-[2.5rem]` is a *separate* token — that grep does not match it) | Exception 1 — tier cards |
| `services.astro` featured card | `rounded-full … shadow-md` pill | Exception 1 — the flagship flag |
| `about.astro`, `index.astro`, `services.astro` | `drop-shadow-xl` on the decorative logo | Exception 2 |
| `blog/[slug].astro`, `blog/view.astro` | `drop-shadow-md` on the post `<h1>` | Exception 3 |
| `contact.astro` ×4, both locales | `rounded-2xl` on the status toast | Documented radius for form panels and toasts |
| `Header.astro` ×2 | `rounded-2xl` mobile-menu rows | Overlay chrome, not page content |
| `Header.astro` ×1 | `shadow-lg` on the floating mobile panel | Overlay chrome — a floating panel must detach from the page |

**Known drift — NOT sanctioned (20 lines).** The sweep missed these; they are documented rather than quietly legitimised:

| Where | What | Verdict |
| :--- | :--- | :--- |
| `services.astro` ×4 CTAs per locale | `shadow-sm` on plain pill buttons | Should be flat — remove on next touch |
| `services.astro` ×5 checklist bullets per locale | `shadow-sm` on the `w-5 h-5` tick circles | Should be flat — remove on next touch |
| `blog.astro` ×1 per locale | `shadow-sm` on the closing CTA pill | Should be flat — remove on next touch |

These were left in place deliberately in the 2026-11-05 audit: the audit's remit was documentation, and removing them is a visual edit that was not requested. They carry no layout or contrast risk, so flattening them is safe whenever those files are next edited.

**Measured state, 2026-11-05:** the grep above returns **49 lines** — `es/services.astro` 14, `en/services.astro` 14, `contact.astro` 4 each, `Header.astro` 3, one per locale in `blog.astro` / `blog/[slug].astro` / `blog/view.astro` / `about.astro` / `index.astro`. Of those, 29 are sanctioned and 20 are the drift below. `rounded-lg` and `rounded-md` return **0**.

### 1.1 Radius Rules

Only three radii exist. Anything else is a bug.

| Radius | Applies to |
| :--- | :--- |
| `rounded-full` | **Every** button, CTA and nav link. Not negotiable. |
| `rounded-[2.5rem]` | Service **tier** cards on `/services` (8 occurrences = 4 tiers × 2 locales). |
| `rounded-2xl` | Form panels, toasts, and the mobile-menu item rows. |
| `0` (no class) | Everything else — tiles, blog cards, bands, images, inputs. |

### 1.2 Hero Pattern

Every public page hero follows one shape, top to bottom:

```astro
<section class="pt-16 pb-14 lg:pt-20 lg:pb-16 bg-slate-50 border-b border-slate-200">
  <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
    <span class="block text-[0.68rem] font-bold uppercase tracking-[0.22em] text-brand-primary">
      Section Label
    </span>
    <h1 class="mt-6 max-w-4xl text-4xl sm:text-5xl lg:text-6xl font-heading text-brand-dark font-semibold leading-[1.05] tracking-tight">
      Headline
    </h1>
    <p class="mt-8 max-w-2xl text-slate-600 text-base lg:text-lg leading-relaxed">
      Supporting sentence, two lines maximum at 832px.
    </p>
  </div>
</section>
```

* Left-aligned inside the 7xl container. No `text-center`, no gradient.
* `font-semibold` (600) — not bold, not extrabold.
* `max-w-4xl` on the h1 and `max-w-2xl` on the paragraph. An unbounded h1 runs to 1181px and looks wrong.
* Page-level hero comments are `pt-16 pb-14 lg:pt-20 lg:pb-16`; mid-page bands are `py-16 lg:py-20`.
* Long-form post heroes (`blog/[slug].astro`) are the exception: `min-h-[400px] md:min-h-[500px] flex items-center` with `py-16 md:py-20` inside, so a 4-line title grows the box instead of being clipped.

### 1.3 Eyebrow / Small-Caps Label

Two sizes exist. Use the existing component rather than copying the classes:

* `ui/SectionEyebrow.astro` — gold hairline rule + `text-[0.68rem] … tracking-[0.22em]`. Accepts `align="left|center"` and `tone="light|dark"`.
* **Tier labels** on `/services` use the tighter `text-[0.65rem] … tracking-[0.18em]` variant, `text-brand-primary` on light cards and `text-brand-accent` on the dark featured card.

On a light surface the rule carries the gold and the text stays forest green, because gold text on light fails contrast.

### 1.4 Tile (the core card pattern)

Used by homepage service tiles, blog article cards, and the à-la-carte rows. Flat, no border, no shadow, colour-only hover:

```html
<a class="group flex h-full flex-col bg-brand-light p-8 lg:p-9
          transition-colors duration-300 hover:bg-brand-primary">
  <h3 class="… text-brand-dark transition-colors duration-300 group-hover:text-white">Title</h3>
  <p class="… text-slate-600 transition-colors duration-300 group-hover:text-white/75">Body</p>
  <span class="… text-brand-primary transition-colors duration-300 group-hover:text-brand-accent">Read more →</span>
</a>
```

**The hover state is a contract.** If you add a child to a tile you must also give it a `group-hover:` colour, or it will disappear against the green fill:

| Child | Base | On `group-hover` |
| :--- | :--- | :--- |
| Title | `text-brand-dark` | `text-white` |
| Body | `text-slate-600` | `text-white/75` |
| Meta | `text-slate-600` | `text-white/60` |
| Accent link | `text-brand-primary` | `text-brand-accent` |
| Divider | `border-slate-200/70` | `border-white/20` |

When a tile is generated twice — once in Astro markup and once in a client script — **both copies must carry identical classes.** `blog.astro` builds the same card a second time for Firestore-hydrated posts; updating only the `.astro` markup leaves late-loading posts on the old design.

### 1.5 Dark Bands

`bg-brand-dark` with gold eyebrows (`text-brand-accent`), white headings, `text-slate-300` body, and `md:divide-white/20` hairlines. Used by the About mission/vision block, the blog advisory callout, the six service-guide heroes and their closing CTA bands, and the mid-page blocks on `/services`.

The FAQ hero is **not** a dark band — it moved to `bg-slate-50 border-b border-slate-200` when the FAQ pages gained a `<Header>` on 2026-11-05. Do not revert it to dark.

### 1.6 Section Rhythm, Dividers, Shadows

* Sections alternate `bg-white` / `bg-slate-50`, separated by `border-t border-slate-200`.
* Multi-column blocks use **hairline dividers** (`md:divide-x md:divide-slate-200`, plus `gap-y-12 md:gap-y-0` when they stack) instead of cards.
* Shadows are effectively banned. `shadow-none` is the default; the only surviving shadows are the two `drop-shadow-*` exceptions, the tier cards, and the `shadow-lg` on the mobile-menu overlay (a floating panel needs to detach from the page).
* Every section puts its content on the same gutter: `max-w-7xl mx-auto px-4 sm:px-6 lg:px-8` → a 32px left edge at ≥1280px. A band using `max-w-5xl`/`max-w-4xl` breaks that alignment and must not be used for body sections.
  * **One sanctioned exception:** the `LegalDisclaimer` band is a centred `max-w-4xl` fine-print notice, so its text sits at ~199px rather than 32px. That is deliberate — legal small print reads as a footnote, not as body copy.

### 1.7 Long-Form Page Pattern (service guides)

A service guide is **four stacked full-bleed bands**, never one narrow column of boxes. Copy this skeleton verbatim for any new long-form page:

```
1. Hero      bg-brand-dark, py-16 lg:py-24, **7xl cap**, h1 font-semibold leading-[1.05]
             + back link text-slate-300, tier label text-brand-accent
2. Intro     bg-slate-50 border-b border-slate-200, py-16 lg:py-20,
             **NO width cap** — px-4 sm:px-6 lg:px-8 only
             → eyebrow + pull statement, max-w-none, text-2xl … 2xl:text-6xl
3. Body      bg-white, py-16 lg:py-20, 7xl — 12-col numbered rails (below)
4. CTA       bg-brand-dark text-white py-16 lg:py-20,
             **NO width cap** — `flex flex-col lg:flex-row lg:items-center gap-8`:
             optional partner logo, then heading + body (`flex-1`), then buttons (`shrink-0`, `lg:justify-end`)
```

**Bands 2 and 4 are deliberately uncapped.** Their backgrounds already bleed, so capping the inner wrapper was what made them read as "a box on a page" rather than a banner. Dropping the cap runs the statement from the 32px gutter to the opposite screen edge, and pins the closing CTA's buttons to that same edge. Measured on `/es/services/paquete-lanzamiento-completo`: statement 32px → 1393px at a 1425px viewport, 0 horizontal overflow at 390 / 768 / 1024 / 1440.

Do **not** extend the no-cap rule to band 1 or 3 — a full-width `<h1>` or full-width body measure is unreadable. The type scale is what makes the banner work, not the raw width.

**No letter monograms in the CTA band.** Placeholder boxes like `GN` / `CVA` were removed on 2026-11-05: they added ~90px of vertical height to the band (a 64px square plus its gap) for no information, which is what made the banner look thick. Do not reintroduce them.

The only logo permitted in a CTA band is **CreedaVA's**, and only on the two CreedaVA guides (`apoyo-creedava`, `creedava-support`) — those pages sell a partner service and must name the partner visually.

Two assets exist, and **picking the wrong one is the whole failure mode**:

| File | Use on | Notes |
| :--- | :--- | :--- |
| `public/images/creedava-logo.svg` | **Light** surfaces only | Brand teal gradient (`#014e73`–`#499644`). Source of the white variant. Never put it on `bg-brand-dark` — it measures ~2.3:1 and reads as a smudge. |
| `public/images/creedava-logo-white.svg` | **Dark** surfaces (`bg-brand-dark`) | Monochrome `#FFFFFF`, same paths, `#FFFFFF` swapped in for the two gradients. This is what the CTA bands use. |

```html
<img src="/images/creedava-logo-white.svg" alt="CreedaVA" width="724" height="602"
     decoding="async" class="h-20 lg:h-24 w-auto shrink-0 self-start lg:self-center" />
```

Notes that are load-bearing:

* **Do not add a `bg-white` plate.** It was tried and rejected: a white box on the dark band looks like a sticker, and it is unnecessary now that the logo itself is white. The wordmark is a stacked lockup, so it needs the height (`h-20`/`h-24`), not a plate.
* **`self-start lg:self-center`** — without it the column flex stretches the image to the full viewport width on mobile.
* **No `loading="lazy"`.** It sat below the fold and never resolved. Use `decoding="async"`.
* The white variant is generated from the colour one by deleting `<defs>` and replacing both `fill="url(#…)"` with `fill="#FFFFFF"`. Regenerate rather than hand-editing if the brand artwork changes.

Because the logo sits in the same row as the heading, it costs no height on desktop: the band measures 307px with the logo and 291–307px on the guides without one. Measured rendering: 115×96 at 1265px, 96×80 at 768/390px.

**The numbered rail is the body unit.** Repeat it per chapter:

```html
<div class="grid grid-cols-1 lg:grid-cols-12 gap-y-6 lg:gap-x-12
            border-t border-slate-200 pt-12 first:border-t-0 first:pt-0">
  <div class="lg:col-span-3">
    <h2 class="lg:sticky lg:top-28 text-[0.68rem] font-bold uppercase
               tracking-[0.22em] text-brand-primary">01 — Section title</h2>
  </div>
  <div class="lg:col-span-9 max-w-3xl space-y-5">…body…</div>
</div>
```

* Do **not** wrap the body in a bordered or filled box. The hairline `border-t` above each chapter is the only separation.
* Sub-lists are `border-t border-slate-200 pt-6 space-y-3`; sub-card grids are `grid … gap-x-10 gap-y-6 border-t border-slate-200 pt-6` with plain children (no per-item radius or border).
* At ≥1024px the rail is 3/12 with `lg:sticky lg:top-28`; it stacks cleanly below that. Measured: rail 264px, body 768px.
* The only dark panel inside the body is `bg-brand-dark text-white p-8 lg:p-10 space-y-5` — flat, no radius.
* Guide pages have **translated slugs**, so every one must pass `altPath` to both `<BaseLayout>` and `<Header>`:

```astro
<BaseLayout … altPath="/en/services/operations-growth">
  <Header slot="header" altPath="/en/services/operations-growth" />
```

Omitting it from `<Header>` makes the language toggle 404, because the default toggle only swaps `/es` ↔ `/en` and keeps the slug.

### 1.8 Article Bodies — Markdown Only

Blog and landing-page bodies carry **no HTML of their own**. `markdownToHtml` +
`processHtmlForBlog` (`src/utils/blog.ts`) wrap the output in this design system; a body that
ships its own markup bypasses every rule above it.

| Allowed | Banned |
| :--- | :--- |
| `##`/`###` headings, paragraphs, **bold-lead** lists, numbered steps | `<div>`, `<table>`, `<section>`, `<figure>`, `<aside>`, `<svg>`, `<span>`, `<p>` |
| One markdown table per comparison | Inline `style="…"`, Tailwind utilities, `rounded-*`, `shadow-*`, `bg-gradient-*` |
| One `>` blockquote callout | Fenced ASCII diagrams (`+---+`, `├─►`) and `<pre>` art |
| One `---` divider | A body `<h1>` — the hero owns the title; the renderer drops a duplicate |
| `![alt](url)` images | Hex colours outside the palette above |
| `:::` visual blocks from the catalog (below) | Hand-written block markup or SVG of any kind |

**Controlled visual blocks.** The one structural addition is the `:::` catalog defined in
`functions/src/blogBlocks.ts` — 31 blocks across six families (data, process, compare, define,
mockup, editorial). The model writes `:::block-name[optional title]`, one pipe-separated plain-text
row per line, and a closing `:::`. `functions/src/blogBlocksHtml.ts` renders all HTML, the in-house
stroke SVG icon set and the brand classes, so styling never leaves the site. A fresh draft must
carry **4-8 blocks, all distinct types, from at least 3 families, never back-to-back**; the last 4
drafts' `blockTypes` are passed as a DO NOT REPEAT list, and `contentQuality.auditArticle(...,
{ expectBlocks: true })` enforces the rules. Data-block source fields must name a real source;
`source-card` URLs must be full `http(s)` links; `:::callout` counts together with a blockquote
callout toward the one-callout limit. Unknown blocks, bad row counts, bad field counts and bad
enums are quality violations.

**The official-sources section is the one fixed block.** Its last H2 is always a plain markdown
bullet list (`- **Name:** description — https://url`); no `:::` block, table or callout may
appear inside it. The gate reports any block there, and the prompt states the format explicitly
so every post's sources section looks identical.

**Preventable defects are repaired before the audit.** `repairBlogBlocks()` runs on every
generated body first: ASCII/box-drawing code fences are removed, a `:::` block inside the
sources section becomes a plain markdown list, a bare-row `:::callout` gets a tone (from a
`[trap]`-style title or `info`), an unknown or malformed block is unwrapped to prose, and extra
callouts are unwrapped so at most one survives. Every fix is recorded in `autoRepairs` on the
draft and shown in the editor's Draft Quality Report, while `qualityIssues` keeps only the
violations that genuinely remain.

**This is enforced, not advisory.** `contentQuality.ts` flags `HTML_BLOCK` (any line starting
with a real block tag), `fencedArt`, visual-block violations, and more than one callout or `---`.
Every blog surface reads the one contract in `functions/src/blogContract.ts` (the server blog
machine in `functions/src/blogMachine.ts`; `src/utils/brand-voice.ts` and
`src/utils/infographics.ts` re-export it for the editor copilot), and
`.agents/skills/blog-visual-designer/SKILL.md` states the same contract.

**Why the guard exists:** a model imitates the example, not the prose. Seven surfaces were still
handing the model ready-made Tailwind card templates while the prose said "use brand colours",
which produced 119 hand-rolled HTML blocks across 12 live posts (2026-12). Every one had to be
rewritten by hand.

---

## 2. i18n Architecture & Translation Mechanics

The website uses a Lightweight Static i18n approach with dictionary files.

### Utility Functions ([src/i18n/utils.ts](file:///home/wicked/Projects/Guia%20Negocios/src/i18n/utils.ts))

* `getLangFromUrl(url: URL)`: Extracts language prefix (`en` or `es`) from the current request URL path. Defaults to `es` (the site's default locale).
* `useTranslations(lang: 'en' | 'es')`: Returns a helper function `t(key)` to look up translation values.

### Example Usage in `.astro` Component:

```astro
---
import { getLangFromUrl, useTranslations } from '../i18n/utils';

const lang = getLangFromUrl(Astro.url);
const t = useTranslations(lang);
---

<h1>{t('nav.services')}</h1>
```

### Adding New Translation Keys
To introduce a new UI string:
1. Open [src/i18n/en.json](file:///home/wicked/Projects/Guia%20Negocios/src/i18n/en.json) and add the key under the appropriate section.
2. Open [src/i18n/es.json](file:///home/wicked/Projects/Guia%20Negocios/src/i18n/es.json) and add the corresponding Spanish translation.
