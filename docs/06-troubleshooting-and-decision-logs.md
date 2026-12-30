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

### ADR 006 — Prompt architecture: separation, schemas, and a measured length floor
* **Date:** 2026-12-11
* **Status:** Implemented (functions deployed; gate covered by `npm test`)
* **Context:** The owner suspected the model integration itself was the weak point. An audit of every AI call site found five structural gaps, and the "2,000–3,500 words" instruction turned out to be one of them.
  * **Nothing measured output.** `generateContentWithAi` returned `response.text` without reading `finishReason`, and the content engine checked no length at all. Measured across the 12 published posts: **average 1,412 ES / 1,496 EN words, 8 of 12 Spanish bodies under 2,000, the shortest 414** — against a prompt asking for 2,000–3,500.
  * **Both languages shared one response** as `===CONTENT_ES===` / `===CONTENT_EN===` delimiter blocks, so each got half the budget and one bad delimiter lost the pair. Four hand-written parsers existed only to repair output we never constrained.
  * **No `systemInstruction`** on any generator (the plumbing existed and only the SEO helper used it); stable brand rules were mixed into the user turn.
  * **No `responseSchema`** anywhere, so every JSON generator ran `JSON.parse` on free text and dropped the whole run when it failed.
  * **No temperature**, so every generator silently ran at the model default — the same prompt could quote a different figure on a re-run.
* **Measured first, then decided.** The model was probed directly against Vertex:
  | probe | result |
  |---|---|
  | `maxOutputTokens` 8192 / 32768 / 65536 | all HTTP 200, accepted |
  | **no ceiling at all** | **23,744 output tokens, 12,531 words, `finishReason: STOP`** |
  | same, second run | 22,065 tokens, 11,736 words, STOP |
  So **there is no API truncation limit** — length was never an infrastructure ceiling. The short articles were self-inflicted by our own word target, and the engine could not even reach that.
* **Decision:**
  1. **`finishReason` is now a hard error.** `AiGenerationIncompleteError` is thrown for `MAX_TOKENS` / `RECITATION` / `SAFETY` / `BLOCKLIST` / `PROHIBITED_CONTENT`, and it is *not* retried on the next model — a partial answer must never be saved as a finished article.
  2. **One call per language, each with its own full budget** (`maxOutputTokens: 24576`). Metadata is a separate schema-enforced JSON call, so the article calls return plain markdown. Spanish is written first and its `##` headings are handed to the English call as a structural outline, which keeps parity without literally translating.
  3. **Stable rules live in `systemInstruction`; only the task is in the user turn.** That is the separation worth having — instructions buried in user content get weaker adherence.
  4. **Schemas** on the metadata, data-journalism and outreach calls. `parseDelimited` was deleted.
  5. **`temperature` defaults to 0.2** (overridable) so factual output is reproducible.
  6. **`WORD_MIN = 3500`**, and a short version is extended once by asking for *additional* H2 sections, then re-measured.
  7. **`src/contentQuality.ts`** audits every draft before it is saved and stores `wordCountEs/En` and `qualityIssues` on the document. `npm test` (node:test, no new dependency) covers the gate with regression cases taken from defects we actually shipped: a 414-word stub, blue `#2563EB`, an invented internal link, a service price.
* **The gate must not cry wolf.** First version flagged `#FFFFFF` and the old Tailwind greys, which made it useless on real infographics. Neutrals are now allowed by measured chroma spread: slate/grey reaches 37, while the forbidden accents are 176 (`#7C3AED`) and 198 (`#2563EB`), so the threshold is 40. The image-slot check is opt-in (`expectImageSlots`) because a finished article legitimately has zero slots.
* **Baseline, not retro-edited:** running the gate over the 12 published posts reports **108 issues** — mostly the length floor, plus real off-palette blues/violets/reds. Existing articles are left as they are; the gate governs what we generate from now on.
* **Not done, deliberately:** no fine-tune. Every failure here was a missing fact or a missing constraint, and a LoRA learns form, not facts — it cannot learn a filing fee or an IRS rule that changed after training, and 12 posts is nowhere near a training set. Retrieval + schema + measurement is the correct layer. Few-shot examples are still absent and would be the next cheap win.
* **Verified:** `functions npm test` 11/11, `astro build` 64 pages, `tsc --noEmit` clean.

### ADR 007 — Article bodies are markdown, and the design system owns all styling

* **Context.** Every generation surface told the model to write its own visuals. `getInfographicSystemPrompt()` shipped six ready-made Tailwind archetypes — metric grids, bar charts, dark tier cards, flow maps, checklists — with `rounded-2xl`, `shadow-sm`, `text-xs`, pill badges and inline `<svg>`. `contentEngine` asked for "2-3 custom HTML/CSS infographic components", and the admin generator asked for "2 to 3 distinct HTML/CSS/SVG visual components". The model copied the examples exactly, which is the documented failure mode: **a model imitates the example, not the prose.** Result: **119 hand-written HTML blocks and 20 ASCII fences across all 12 published posts**, plus 9 language versions that repeated their own title as an `# H1`. All of it violated `docs/03` §1 (flat surfaces, hairline dividers, no card shadows, no pill badges, no gradient washes) and all of it had to be rewritten by hand.
* **Decision.**
  1. **The output contract is markdown.** No HTML, no inline SVG, no code fences, no ASCII/box diagrams, no `<h1>` in the body. Stated in `getInfographicSystemPrompt()`, `getBrandVoicePrompt()`, `contentEngine`'s `brandRules` and its extension call, and the admin generator prompt.
  2. **The HTML archetypes are deleted, not restyled.** `src/utils/infographics.ts` now exports the palette tokens plus a markdown-only prompt; the six HTML templates are gone. Visual variety is expressed as comparison table / data table / step list / definition list / one callout / one `---`.
  3. **The gate enforces it.** `contentQuality.ts` gained `HTML_BLOCK` — any line starting with a real `<div|table|section|figure|aside|svg|span|p` tag is a violation. `<por ejemplo` is not a tag and is not flagged (regression test).
  4. **The skills were fixed too.** `.agents/skills/blog-visual-designer/SKILL.md` was a 313-line catalog of HTML archetypes — the same defect in agent form — and now documents markdown forms only. The SEO skill's checklist item "2 to 3 responsive visual graphics embedded flush to column 0" became "1 to 2 markdown visuals".
* **Retired with it:** `readTime` is no longer read from Firestore. It was written once and never recomputed, so all 12 posts advertised 7-9 minutes for articles of 2,100-3,700 words. `estimateReadTime()` derives it from the body at 200 wpm everywhere it is shown (listing, article, view shells).
* **Ordering:** the blog listings were already newest-first; the visible disorder was five posts sharing one publish date. The sort now falls back to the slug so same-day cards are stable across builds.
* **Verified:** `functions npm test` **20/20**, gate over the 12 live posts **0 issues** (the new rule does not cry wolf on clean content), `tsc --noEmit` clean, build 64 pages, `verify-built-blog-pages` **24/24**.

### ADR 008 — One blog machine for every draft generation surface

* **Date:** 2026-12-17
* **Status:** Implemented in code (functions need deploy; verified by `functions npm test` 29/29, `tsc` build and `astro build` 64 pages)
* **Context:** The owner generated a draft from `/admin/blog` and it broke the site's own rules: titles 87/85 chars (103/101 rendered with the 16-char brand suffix, against the ≤54 stored budget), only one body image plus the cover, two blockquote callouts, two `---` rules, and no `qualityIssues` / `targetKeyword` / `researchSources`. Root cause: **four generators existed**, each with its own prompt, parser and save payload:
  1. `functions/src/contentEngine.ts` (`scheduledContentEngine`) — had the full rules, quality gate and image registry.
  2. `src/pages/admin/blog.astro` ("Generate Draft with Gemini") — a browser-built delimiter prompt, one image slot, no audit, no title check until a previous partial fix.
  3. `functions/src/dataJournalism.ts` (`scheduledDataJournalism`) — asked for a body H1 (banned), no title budget, no body images, hardcoded `readTime`, no audit.
  4. `src/pages/admin/blog/editor.astro` (copilot) — a revision operation that imported two rule helpers but not the full contract.
  Fixes had been landing in whichever file was being edited, so rules drifted. `auditArticle` also missed duplicated callouts and horizontal rules because it had no check for them.
* **Decision:**
  * **`functions/src/blogContract.ts`** is the only prompt contract: brand voice, article shape, markdown-only visual system, title budget, two-image-slot rule and article length. `buildBlogGenerationPrompt()` assembles it with live research, the internal-link allowlist and optional verified data.
  * **`functions/src/blogMachine.ts`** is the only generation pipeline: metadata JSON call → title validation + one rewrite (refuses to save out-of-budget titles) → ES article call → EN article call with ES headings as outline → short-article extension → internal-link repair → `auditArticle` → unique cover + two body photos from `images.ts` → canonical draft object. `saveBlogDraft()` is the only save shape, always status `Draft`.
  * **All three draft generators now call it:** `scheduledContentEngine` (GSC keyword, extra GSC fields), `scheduledDataJournalism` (SBA dataset metadata as `verifiedData` + strict no-fabrication extra rules, and `research: false` per ADR 004), and the admin button through the new `generateBlogDraft` callable (topic + optional keywords + primary language; timeout 540s, client 560s, App Check + admin email guard).
  * **Pure shared modules moved server-side:** `functions/src/internalLinks.ts` (allowlist + repair) and `functions/src/contentQuality.ts` (gate + title budget). `src/utils/internal-links.ts`, `src/utils/brand-voice.ts` and `src/utils/infographics.ts` are now thin re-exports, so the editor copilot uses the same brand/visual/rules text.
  * **The gate grew two checks:** `>1` blockquote callout and `>1` horizontal rule are now violations (the bad draft had two of each).
  * **Fallback cover** is the documented local asset `/images/og/og-blog.png` (ADR 005), not a hardcoded stock photo.
  * **Removed:** browser-side delimiter parser, duplicate prompt text and per-surface save payloads; `contentEngine`'s export of `fetchCoverImage` and its `slugify`/`insertBeforeSources` copies; `dataJournalism`'s prompt and JSON schema.
* **What stays separate:** the editor copilot is a revision operation (it edits an existing document) and still uses `aiModel.generateContent`; it shares the contract prompts but not the generation pipeline.
* **Consequences:** fixing a rule now means editing two shared modules (`blogContract.ts` / `contentQuality.ts`) instead of four files. All blog drafts carry `qualityIssues`, word counts, research sources/queries and removed invented links; the editor shows them in a read-only Draft Quality Report panel. `readTime` is no longer written by the machine (reading time is derived at render time). Functions must be redeployed for the new callable and scheduled engines to pick this up; the admin page also needs the hosting build from `main`.
* **Follow-up (2026-12-17, post-unification audit):** body-image slots that resolve to no stock photo now append a `qualityIssues` entry instead of disappearing silently; the editor requires both Spanish and English titles and renders the stored quality report; `saveBlogDraft` stopped writing the retired `readTime` field; `scheduledDataJournalism` skips when the SBA API returns only datasets an existing draft already covers; the fallback cover path is shared from `blogContract.ts` (`DEFAULT_COVER_IMAGE`); `dataJournalism.ts` uses Node's global `fetch` and the undeclared `node-fetch` import is gone; `docs/04` callable count corrected to 11 and the secret table now lists the server-side readers of `pexelsKey`/`unsplashKey`/`geminiKey`.

### ADR 009 — Controlled visual blocks: a 31-block `:::` catalog the site renders

* **Date:** 2026-12-17
* **Status:** Implemented in code (functions + blog renderer; verified by `functions npm test` 41/41, `tsc` build and `astro build` 64 pages). Functions and hosting need deploy.
* **Context:** articles carried only tables and stock photos. ADR 007 banned model-authored HTML/SVG because the model copies examples (119 hand-written blocks across 12 posts). Pure markdown cannot express a process flow, stat strip, comparison matrix or mockup, so the owner asked for visuals again — without repeating one generic template across every post. Evaluated: Canva Connect Autofill (needs Canva Pro + user OAuth, returns an async raster design from a human-made template), Figma REST API (reads/exports human-authored files; not a generation pipeline), Mermaid (renders its own SVG theme with its own look, needs a runtime or headless build, accepts invalid syntax), Lucide (ISC/MIT icon set; we redraw 24 stroke icons in-house to avoid a dependency). None fits responsive accessible body blocks.
* **Decision:**
  * **`functions/src/blogBlocks.ts`** is the catalog + parser: 31 blocks in six families (`data` stat-row/stat-hero/bar-compare/before-after/fee-breakdown; `process` steps/timeline/flow/checklist/cycle/calendar; `compare` versus/pros-cons/myth-fact/quadrant/decision-path; `define` term-grid/acronym-breakdown/key-takeaway/glossary-list; `mockup` mockup-search/mockup-browser/mockup-phone/mockup-document/mockup-card/mockup-map; `editorial` callout/pullquote/source-card/do-dont/icon-strip). Model writes `:::block-name[optional title]` + pipe-separated plain-text rows + `:::`.
  * **`functions/src/blogBlocksHtml.ts`** owns every pixel: flat surfaces, hairline borders, brand tokens, radius 0, no shadows, inline in-house stroke SVG icons (`aria-hidden`), escaped model text. Unknown block names render `''`. No new dependency; no model HTML/CSS/SVG.
  * **Prompt:** `getVisualBlocksPrompt()` is generated from the catalog (no second list to drift) and appended to `getInfographicSystemPrompt()`; `buildBlogGenerationPrompt` passes `avoidBlockNames`.
  * **Variety, not one template:** 4-8 blocks per article, max 1 of each type, at least 3 families, never two blocks back-to-back (or separated only by a heading); never next to an image/table. `blogMachine` reads the last 4 drafts' `blockTypes` (stored on every draft) and tells the model to avoid them.
  * **Gate:** `parseBlockDirective` validates unknown names, row ranges, field counts, enums (`yes|no`, callout tones, icon names), percent 0-100 and `source-card` http(s) URLs. `:::` callouts count with blockquote callouts toward the one-callout limit. `auditArticle(..., { expectBlocks: true })` enforces the minimum count/families on fresh drafts; existing posts and non-draft audits are unaffected.
  * **Renderer wiring:** `markdownToHtml` parses the fences; EasyMDE preview renders through `markdownToHtml`, so the admin editor shows blocks too.
* **Tested:** `functions/src/test/blogBlocks.test.ts` covers catalog uniqueness, parsing/validation, escaping, all 31 renderers, gate acceptance/rejection and prompt/avoid list; `functions npm test` 41/41, `astro build` 64 pages.
* **Deferred:** media blocks (`photo-strip`, `image-caption`) need extra stock-image slots in the machine; a metric block for real-world datasets can be added by extending `BLOCK_SPECS` only.
* **Follow-up (2026-12-17, after first generated post):**
  * **Official-sources section locked.** The first draft put a `:::source-card` block inside `## Fuentes Oficiales y Recursos Consultados`, so that section looked different from every other post. The prompt now states the fixed plain-bullet format, `contentQuality` flags any visual block inside the official-sources H2, and `repairBlogBlocks` flattens one to `- [Name](url)` bullets.
  * **Auto-repair before the audit.** The first draft still had preventable defects (a `:::callout[trap]` with bare prose rows, a duplicate callout after a blockquote, and 19 lines of fenced ASCII diagrams in the English body). `repairBlogBlocks()` now runs before `auditArticle`: it removes ASCII code fences, supplies a callout tone, unwraps unknown/malformed blocks and extra callouts, and records each fix in `autoRepairs` (shown in the editor's Draft Quality Report). `qualityIssues` holds only what genuinely remains.
  * **Post data repaired.** Published post `jbe3UVZ6OuzsZDqCalJb` (`/es/blog/como-configurar-perfil-negocio-google/`) was rewritten in Firestore with the repair pass: ES `source-card` → plain bullet list, EN ASCII fences removed and extra callout unwrapped, `qualityIssues` cleared, `autoRepairs` recorded. The duplicate legacy draft `uBJrhkZpOVuj404Ri9bk` (same slug, 87/85 titles) still exists and needs deletion.
  * **Live delay:** the post was published 16:10Z on 2026-12-17, after the last Hosting build (16:01Z), so the live URL was still the noindex shell — publishing writes Firestore only; a push to `main` rebuilds hosting.
  * **Automatic listing refresh (2026-12-30):** blog listings remain static at build time, so publishing Firestore content alone does not update cards or counts until Hosting rebuilds. `.github/workflows/firebase-hosting-merge.yml` now runs on every `main` push and on an hourly schedule at minute 17, plus manual `workflow_dispatch`. This refreshes the build-time blog index and bilingual listing pages without requiring a code commit.
  * **Verified publication refresh:** the 2026-12-30 small-business planning post was published in Firestore and was reachable by both localized routes, but the live listing still reported 13 posts. A fresh build generated both localized article routes and included the titles in the listing index; the rebuild deployment completed successfully.

## 2026-12-17 — Blog listing pagination, category filter, shared components

* **Goal:** the blog grid rendered every Published post on one page (13 at the time) and would grow weekly without limit; no category filter existed.
* **Pagination — static, 10 per page.** `BLOG_PAGE_SIZE = 10` (`src/utils/blog-categories.ts`). Page 1 keeps `/es|en/blog/`; later pages are `/es|en/blog/page/[page]/` generated from `getBlogPosts` (getStaticPaths). Page 1 promotes the newest post to a full-width featured card (featured + 9 = 10). Paginated pages self-canonical, carry ES↔EN hreflang only when the twin page exists (`altPath`/`noAlternate`), and are excluded from the sitemap (still linked from `<nav>`). At 1 post/week from 13 posts: page 3 starts with the 21st post (~8 weeks out), page 4 with the 31st (~10 weeks later).
* **Category data.** New `blogs.category` field, one key per post shared by both languages: `llc`, `impuestos`, `licencias`, `contabilidad`, `banca-credito`, `marketing`, `primeros-pasos` (`functions/src/blogCategories.ts`); labels in `src/i18n/{es,en}.json` → `blog.categories`. All 13 published docs backfilled by `scripts/set-blog-categories.mjs` (dry-run default, backup at `~/guianegocios-backups/blog-categories-2026-12-17T21-38-03-769Z.json`). `blogMachine` metadata schema now requests `category` (normalized/validated; invalid → `''` → editor shows "Uncategorized"), `saveBlogDraft` writes it, admin editor has a **Listing Category** select (load + save). Uncategorized posts still render — badge falls back to the first keyword.
* **Filter + search — client-side over a build-time index.** `BlogListing.astro` embeds `#blog-index` JSON (all posts, categories, preformatted dates, optimized image URLs) and renders matches from it; category chips (`aria-pressed`, FAQ pattern) + search box combine, counts update, URL state `?cat=&q=` via `replaceState` (popstate re-reads). While filtering, pagination is hidden and all matches show in one grid; clearing restores the server-rendered page HTML snapshot. No Firestore fetch at runtime — removed the old `getDocs` hydration that rebuilt the grid from live docs and injected unescaped fields via `innerHTML` (stored-XSS sink and source of cards whose detail page 404'd until the next rebuild). Client card HTML escapes every value (`escapeHtml`/`safeUrl`).
* **Shared components.** `src/components/blog/BlogCard.astro` (standard + featured), `BlogPagination.astro`, `BlogListing.astro`; both locale listing pages are now thin wrappers (previously ~345-line near-duplicates). All listing UI strings moved to `blog.*` in both locale files.
* **Verified:** `astro build` 68 pages; `dist/es/blog/` 10 cards (1 featured), 8 filter buttons, pager with `/es/blog/page/2/`; `dist/es/blog/page/2/` 3 cards, self-canonical, hreflang twin, `Mostrando 11–13 de 13 guías`; EN twin pages match; sitemap still 46 URLs (pagination excluded); functions `tsc --noEmit` clean.

