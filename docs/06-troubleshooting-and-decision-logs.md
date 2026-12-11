# Troubleshooting & Architectural Decision Records (ADR) — Guia Negocios

## 1. Common Issues & Troubleshooting

### Issue 1: Firebase Permission Denied on Firestore Queries
* **Symptom:** `FirebaseError: Missing or insufficient permissions` when fetching blog documents or saving in `/admin/blog/editor`.
* **Cause:** `firestore.rules` is blocking access or authentication context is unverified.
* **Fix:** Inspect `firestore.rules`. Public read is granted per collection (`blogs`, `landingPages`, `seoSchemas`), and unauthenticated **create** is granted for `contacts` / `notifications` / `mail`. Everything else is admin-only, and "admin" is an **email** check — `email.lower().matches('.*@guianegocios[.]net')` — not merely `request.auth != null`.
* **Note:** `endsWith` is **not** a valid rules function and fails validation silently; use the `matches()` form above. Admin pages and the blog editor additionally depend on App Check being satisfied (see `docs/04-firebase-and-cms.md`).

### Issue 2: EasyMDE Editor Fails to Render on Astro Hydration
* **Symptom:** Textarea displays as plain text without Markdown toolbars in `/admin/blog/editor`.
* **Cause:** EasyMDE requires browser DOM window context (`window`, `document`) which is not available during Astro SSG build step.
* **Fix:** Wrap EasyMDE initialization inside client scripts (`<script>` tag with `is:inline` or inside `DOMContentLoaded` event listener).

### Issue 3: Broken Relative Links between English and Spanish Pages
* **Symptom:** User clicks language switcher and ends up on a 404 page.
* **Cause:** Route slug mismatch between `/en/` and `/es/`.
* **Fix:** Use `BaseLayout.astro` automatic `alternatePath` resolution or ensure both English and Spanish page routes share standardized route targets.
* **Gotcha — `altPath` is needed in TWO places.** `BaseLayout` computes `alternatePath` from its own `altPath` prop, but `<Header>` computes its toggle independently: with no `altPath` it only swaps `/es` ↔ `/en` and **keeps the slug**. So a page with a translated slug that passes `altPath` to the layout alone ships a toggle that 404s. This was live on all six service guides until 2026-11-05 — production's `firebase.json` 301s masked it, so it only showed in `astro dev`.
* **Detect it** by crawling `dist`: any `href` with no matching `dist/…/index.html` and no `firebase.json` redirect is a broken toggle or link. The only expected hit is `/404`, because Astro emits `dist/404.html` rather than `dist/404/index.html`. The link total itself is not stable — it grows with published content (1292 on 2026-11-05, 1354 on 2026-11-06) — so gate on "missing === 1", never on the total.

```astro
<BaseLayout … altPath="/en/services/operations-growth">
  <Header slot="header" altPath="/en/services/operations-growth" />
</BaseLayout>
```

### Issue 4: `firebase deploy` Fails with "Your credentials are no longer valid"
* **Symptom:** every deploy aborts with `Authentication Error: Your credentials are no longer valid. Please run firebase login --reauth`, even though `npx firebase login:list` prints a logged-in address.
* **Cause:** the cached refresh token has expired. `login:list` reports the *stored account*, not whether the token still works, so it looks healthy when it is not.
* **Fix:** run `npx firebase login --reauth` **interactively** — it opens a browser and needs a human sign-in. An agent cannot do this, and must not ask for the token or password. After re-auth, re-check `npx firebase use` resolves `guianegocios-prod` before deploying.
* **Note:** re-authing can switch the active account (it went from `john@creedava.com` to `info@guianegocios.net` on 2026-11-05). Confirm the account belongs to the target project before pushing to production.

---

## 2. Architectural Decision Records (ADR)

### ADR 001 — Database Migration from Markdown Files to Cloud Firestore
* **Date:** 2026-06-15
* **Status:** Approved & Implemented
* **Context:** Originally, blogs were stored as static markdown files in `src/content/blog/`. However, non-technical team members needed an online dashboard to edit, publish, and analyze post performance.
* **Decision:** Migrated blog storage to Firebase Cloud Firestore collection `blogs`, using dynamic Astro routes `/en/blog/[slug].astro` and `/es/blog/[slug].astro`.

### ADR 002 — Adoption of Gemini AI Copilot inside Admin EasyMDE Editor
* **Date:** 2026-07-02
* **Status:** Approved & Implemented
* **Context:** Content creation in both English and Spanish required significant manual formatting effort for markdown headings and imagery.
* **Decision:** Integrated Google Gemini model (`firebase/ai`) directly into `/admin/blog/editor.astro` to generate structured Markdown drafts directly into the EasyMDE instance.

### ADR 003 — Standardizing Tailwind CSS v4 Engine
* **Date:** 2026-07-20
* **Status:** Approved & Implemented
* **Context:** Tailwind CSS v4 provides native `@tailwindcss/vite` integration, reducing build times and simplifying custom brand design tokens.
* **Decision:** Updated build pipeline to Tailwind v4 and migrated brand tokens (`brand-primary`, `brand-dark`, `brand-gray`) into `src/styles/global.css`.

### ADR 004 — Live research grounding for every AI-written draft
* **Date:** 2026-12-11
* **Status:** Implemented (functions deployed; verified by type-check + live endpoint probes)
* **Context:** The Brave Web Search key went live on 2026-12-11, but nothing that *wrote* content ever saw the results. `generateContentWithAi()` had no tools, no grounding and no source list, so every article, FAQ and meta description was written from model recall alone — the same recall that had already produced unverifiable figures. Separately, the SEO agent's search layer reported `ok` with zero findings whenever no search backend was configured, and `keyword-gaps` used a web result's `title` (an article headline such as *"Cómo Crear una LLC en Tennessee en 2026: Guía Completa"*) as a tracked keyword.
* **Decision:** one shared primitive module, `functions/src/webSearch.ts`, and honest reporting from every consumer.
  * `searchWeb()` — Brave Web Search; real URLs + snippets. Returns `[]` if no key or on failure.
  * `suggestQueries()` — Google Autocomplete; real **query strings**. Returns `{ suggestions, ok }` so an empty answer (Google simply has no completions) is never confused with a failed endpoint.
  * `buildResearchBrief()` / `formatResearchBrief()` — de-duplicated, capped source list rendered as a prompt block with citation rules; renders `""` when there is nothing to cite, so prompts are byte-identical to before when unconfigured.
  * **URLs and suggestions are not interchangeable.** Brave has no working suggestion endpoint (its `/res/v1/suggest` path answers with an HTML document — verified 2026-12-11), and a web result's `title` is an article headline, not a keyword. Query expansion must use Autocomplete; competitor/backlink work must use web search.
  * Grounded surfaces: `contentEngine` (scheduled Wednesday drafts, which also persist `researchSources`/`researchQueries` on the draft for review) and the admin blog generator via an optional `research: string[]` argument on the `generateAiContent` callable. The **key never leaves the server** — callers pass topic queries only.
  * Honest degradation: `serp-analysis`, both backlink sweeps and `keyword-gaps` discovery now return `status: 'skipped'` with a reason instead of `ok` with 0 findings. `searchWithQuota()` no longer fabricates `link: ''` pseudo-hits from Autocomplete.
  * `dataJournalism` deliberately **not** grounded: it is a dataset-metadata reporter whose contract is "we hold metadata only, derive no statistic", and injecting unrelated web snippets would weaken that guard rather than strengthen it.
* **Consequences:** drafts can now be fact-checked against a named source list. Verified figures still require a human reviewer; grounding constrains what the model may assert, it does not make the model correct. Cost is bounded — a content-engine run costs at most 1 search, and discovery costs 0 (Autocomplete is free but still counts against `maxQueriesPerSkill` so one cap bounds all network units).

### ADR 005 — One photo is used once, and the registry is the only source of truth
* **Date:** 2026-12-11
* **Status:** Implemented (functions deployed; live post data repaired and re-verified)
* **Context:** The owner reported repeated images. Measured across the 12 published posts: 22 body-image references but only 12 distinct photos, with `photo-1454165804606-c3d57bc86b40` appearing in **4 different articles**. Four independent causes, all real:
  1. `fetchCoverImage()` returned `photos[0]` for the search term, so similar terms always resolved to the same top hit.
  2. The scheduled engine fetched the cover and both body slots **in parallel** with near-identical queries (`X`, `X office`, `X documents`), so they collided with each other.
  3. It never read or wrote the `usedImages` registry that the admin editor already maintained — the registry had 34 entries and zero of them came from the generator.
  4. A hardcoded Unsplash photo was the fallback in 8 places, including `editor.astro`, which **stamped it onto every post saved without an image**.
* **Decision:** a single server-side module, `functions/src/images.ts` (`fetchStockPhoto`, `loadUsedImageKeys`, `recordUsedImage`, `imageKey`, `isOffTopicPhoto`), and one shared branded fallback, `src/utils/image-fallbacks.ts`.
  * Selection reads the registry **plus the live content** of `blogs` and `landingPages`, because posts written by the generator were never registered.
  * Slots are filled **sequentially**, each reserving its pick, so one article cannot reuse a photo.
  * Off-topic subjects are rejected server-side too (the filter only existed client-side; a sales-tax post once shipped a bullring).
  * `fetchCoverImage()` keeps its export but delegates, so `dataJournalism` inherits the behaviour.
  * The fallback is now a local branded asset (`/images/og/og-blog.png`), not a stock photo — a constant fallback can never stay unique, and a local asset costs no third-party request.
* **Not grounded, on purpose:** `landing-pages/builder.astro` is a per-block chat where most prompts are edits ("hazlo más corto"); every request would cost a paid search for a query that is not searchable. `reports.astro`, the site-wide audit summary and the SEO synthesizer summarize **measured internal data** and explicitly forbid external benchmarks, so web sources would work against them.
* **Repair:** the published data was corrected with `scripts/dedupe-stock-photos.mjs` (backed up, dry-run first). ⚠️ Its first version substituted the photo **id** instead of the whole URL and produced 404s (`images.unsplash.com/8962452`); `scripts/repair-mangled-photos.mjs` rebuilt the affected fields from the backup. Lesson: a de-duplication script must replace the **entire URL token**, and a post-write check must verify every URL resolves — not just that the duplicate is gone.
* **Verified:** 12 posts → 12 distinct featured images, 0 body-image repeats across posts, all 25 distinct image URLs HTTP 200. The 7 remaining "×2" body hits are bilingual twins — the same photo in one article's ES and EN bodies, which is correct.
