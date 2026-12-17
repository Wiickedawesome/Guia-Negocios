# Firebase Data Architecture & Content Management System — Guia Negocios

## 1. Firebase Architecture Overview

The system interacts with Firebase via client-side SDK singletons (`src/lib/firebase.ts`) and Firebase Admin SDK in Cloud Functions.

```
                            ┌────────────────────────┐
                            │   src/lib/firebase.ts  │
                            └───────────┬────────────┘
                                        │
                       ┌────────────────┴────────────────┐
                       ▼                                 ▼
             Cloud Firestore (db)          Gemini on Vertex AI (ai / aiModel)
```

---

## 2. Cloud Firestore Schemas

### Collection: `blogs`

Each document in the `blogs` collection represents a bilingual blog article.

| Field Name | Type | Description |
| :--- | :--- | :--- |
| `titleEn` | `string` | English title of the blog post |
| `slugEn` | `string` | English URL slug (unique identifier for `/en/blog/[slug]`) |
| `contentEn` | `string` | Markdown raw content string for English version |
| `titleEs` | `string` | Spanish title of the blog post |
| `slugEs` | `string` | Spanish URL slug (unique identifier for `/es/blog/[slug]`) |
| `contentEs` | `string` | Markdown raw content string for Spanish version |
| `status` | `string` | Publication state (`"Published"` \| `"Draft"`) |
| `publishDate` | `string` | ISO 8601 publication timestamp |
| `createdAt` | `string` | ISO 8601 creation timestamp |
| `author` | `string` | Author name or `"Equipo GUIA NEGOCIOS"` |
| `metaDesc` | `string` | English SEO summary for meta description tags |
| `metaDescEs` | `string` | Spanish SEO summary; `/es/` pages read this field |
| `keywords` | `array<string>` | Related SEO tags and search keywords |
| `category` | `string` | Listing category key — one of `llc`, `impuestos`, `licencias`, `contabilidad`, `banca-credito`, `marketing`, `primeros-pasos` (`functions/src/blogCategories.ts`). Drives the blog-listing filter chips and card badge; labels live in `src/i18n/{es,en}.json` → `blog.categories`. Requested from the blog machine, editable in the admin editor's **Listing Category** select. Legacy posts without it still list (badge falls back to the first keyword). |
| `qualityIssues` | `array<string>` | `auditArticle` violations recorded by the blog machine on the draft; shown in the editor's read-only Draft Quality Report panel |
| `wordCountEs` / `wordCountEn` | `number` | Measured word count per language version |
| `researchSources` / `researchQueries` | `array` | Live sources the draft was written from, so a reviewer can verify claims |
| `removedInternalLinks` | `array<string>` | Invented internal paths unwrapped during generation |
| `blockTypes` | `array<string>` | Visual block types the draft used; the blog machine passes the last 4 drafts' types to the prompt as a DO NOT REPEAT list |
| `autoRepairs` | `array<string>` | Deterministic fixes applied before the audit (ASCII code fences removed, malformed blocks unwrapped, sources-section blocks flattened to a plain list) |
| `views` | `number` | Real-time page view counter |
| `targetKeyword` | `string` | Primary SEO target keyword for the post |
| `language` | `string` | Source language of the draft (`"es"` etc.) |
| `featuredImage` | `string` | Hero image URL used for the post card and OG image |
| `imageCredit` | `string` | Attribution string for the hero image (e.g. `"Photo by Unsplash"`) |
| `authorAvatar` | `string` | Path to the author avatar asset |
| `readTime` | `string` | **Legacy — not read.** Reading time is derived at render time by `estimateReadTime()` (200 wpm) from the body word count, so a hand-edited post is always correct without a migration. |
| `updatedAt` | `string` | ISO 8601 last-modified timestamp |

> **Title-length budget (enforced by the SEO agent's crawler):** the rendered `<title>` is
> `titleEn`/`titleEs` (or `landingPages.title`) **plus `" | GUIA NEGOCIOS"` (16 chars, appended
> by `BaseLayout` via `t('site.title')`)**. The crawler flags rendered titles outside **25-70
> chars**, so stored titles should stay **≤ 54 chars** (≈ 40-52 is the sweet spot for SERP
> display). To check: run a build and grep `<title>` in `dist/`, or read the length in the
> admin blog editor before saving.

> **Editing these fields is not publishing — and publishing is not deploying.** Astro renders
> the blog from Firestore at **build time**. Setting `status: "Published"` in the admin UI only
> changes the document; the live site keeps serving the previous build until `main` is pushed
> and CI deploys hosting. Until then the slug resolves to a **`noindex` shell** (canonical
> `/es/blog/view/`) and stays out of the sitemap. Always confirm a publish by checking that the
> URL is present in `https://guianegocios.net/sitemap-0.xml`. This has caused two separate
> incident batches (F-A71, F-A78).

> **Bilingual meta descriptions are two fields.** `metaDesc` is the **English** description and
> `metaDescEs` the **Spanish** one; `/es/` pages read `metaDescEs` and fall back to a derived
> excerpt of `contentEs` when it is empty. The server blog machine requests both as JSON
> metadata fields (`metaDescEs` / `metaDescEn`), but the editor form still exposes only
> `metaDesc` — set `metaDescEs` manually when retitling or rewriting a Spanish post.


---

## 2b. Other Firestore Collections

The database currently has **18 root collections**. The public-facing content ones are:

| Collection | Access | Purpose |
| :--- | :--- | :--- |
| `blogs` | public read | Bilingual blog articles (above) |
| `landingPages` | public read | Stored HTML for `/lp/[slug]` campaign pages, injected via `set:html` |
| `seoSchemas` | public read | FAQPage JSON-LD strings emitted by `AeoInjector.astro`; each document has `keyword`, `status`, `schemaStr` |
| `settings` | admin only | Site configuration. `settings/admin` holds API keys and integration settings |
| `contacts` | create-only for anyone | Contact and LP lead submissions |
| `notifications` | create-only for anyone | Admin notification feed for the above |
| `mail` | create-only for anyone | Outbound email queue consumed by the `firestore-send-email` extension; `to` must be `info@guianegocios.net` unless the writer is an admin |
| `usedImages` | admin only | Dedupe registry so a stock photo is not reused across posts |

The remaining collections are written by the SEO agent and its admin pages: `agent-runs`, `seoAudits`, `keywords`, `keyword-gaps`, `backlinks`, `reports`, `citation-audits`, `onpage-audits`, `linkOutreach`, `integrations`. `reports` is shared — the agent writes `reports/seo-weekly__<date>` documents alongside human-created reports, which is intentional.

### Web search and AI grounding

All outbound search lives in `functions/src/webSearch.ts` (see ADR 004 in `docs/06-troubleshooting-and-decision-logs.md`):

| Function | Backend | Returns |
|---|---|---|
| `searchWeb(query, count)` | Brave Web Search (`X-Subscription-Token`) | real URLs + snippets; `[]` when no key or on failure |
| `suggestQueries(seed, limit)` | Google Autocomplete | `{ suggestions, ok }` — real query strings; `ok:false` means the endpoint failed, an empty list with `ok:true` means Google has no completions |
| `buildResearchBrief(queries)` | `searchWeb` | de-duplicated, capped `WebSource[]` |
| `formatResearchBrief(brief)` | — | prompt block with citation rules, or `""` when there is nothing to cite |

The Brave key is `settings/admin.braveKey`, read at call time — saving or rotating it needs no deploy. **The key never reaches the browser:** the `generateAiContent` callable accepts an optional `research: string[]` of topic queries and builds the brief server-side.

Every blog draft produced by the unified blog machine (`functions/src/blogMachine.ts`) stores `researchSources[]` and `researchQueries[]` so a reviewer can check any figure against the exact pages the model was given.

Grounded surfaces: every blog draft — the scheduled `scheduledContentEngine`, the admin "Generate Draft with Gemini" button through the `generateBlogDraft` callable, and `scheduledDataJournalism` — runs the same machine and inherits its live research. The landing-page generator passes the topic, and the blog editor copilot passes the post title plus its first keyword — it is instructed to add "verified authoritative external sources", which without a source list it used to invent.

### Stock photos

`functions/src/images.ts` owns photo selection for every server-side generator, now including the admin "Generate Draft with Gemini" callable (it runs the server blog machine). `src/utils/unsplash.ts` remains for the admin editor's manual image picker. Both de-duplicate against the same `usedImages` collection plus the images already stored in `blogs` and `landingPages`, and both reject the same off-topic subjects.

| Concern | Rule |
|---|---|
| Reuse | A photo is used once. Selection skips every key already present in the registry or in live content. |
| Same article | Slots are filled sequentially and each pick is reserved, so cover ≠ body 1 ≠ body 2. |
| Distinguishable twins | One article may use the same photo in its ES and EN bodies — that is one article, not a repeat. |
| Fallback | `/images/og/og-blog.png` via `src/utils/image-fallbacks.ts`. Never a stock photo: a constant fallback cannot stay unique. |
| Exhausted search | If every result for a term is already used, a repeat is taken and logged rather than shipping no image. |

Repair tools: `scripts/dedupe-stock-photos.mjs` (dry-run by default) and `scripts/repair-mangled-photos.mjs` (rebuilds fields from a backup).

> **Rules summary:** public read for `blogs` / `landingPages` / `seoSchemas`; anonymous **create** for `contacts` / `notifications` / `mail`; everything else admin-only. "Admin" is determined by **email** (`email.lower().matches('.*@guianegocios[.]net')`), not by `request.auth != null`. `endsWith` is not a valid rules function and fails validation silently.

---

## 3. Markdown Transformation Pipeline (`src/utils/blog.ts`)

When a blog document is fetched from Firestore:

1. **`markdownToHtml(markdown: string)`**: Parses raw markdown into structured HTML. Replaces Unsplash image syntax with lazy-loaded `<img>` tags, formats blockquotes, and renders `:::` visual blocks through the allow-listed renderer (`functions/src/blogBlocksHtml.ts` — unknown names are dropped).
2. **`processHtmlForBlog(html: string)`**: Analyzes `<h2>` and `<h3>` tags in the HTML, injects unique `id="..."` anchor attributes, and generates a structured Table of Contents (ToC) array. A body `<h1>` is **dropped** — the hero renders the title, so keeping it would print the title twice.

> **Article bodies are markdown only.** No HTML, no SVG, no fenced ASCII diagrams, no body `<h1>`.
> The rule, its rationale and the enforcement gate are in
> [docs/03](file:///home/wicked/Projects/Guia%20Negocios/docs/03-styling-and-i18n.md) §1.8 — every
> generation surface must state it, because a model imitates the examples a prompt shows it.

> **Reading time is derived, never stored.** `estimateReadTime()` (200 wpm, matching the content
> engine's own `Math.round(words/200)`) runs on the rendered body in `getBlogPosts`, both listing
> pages and both `view` shells. The Firestore `readTime` field is legacy and read nowhere.

---

## 4. EasyMDE & Gemini AI Copilot Integration

Inside [src/pages/admin/blog/editor.astro](file:///home/wicked/Projects/Guia%20Negocios/src/pages/admin/blog/editor.astro):

* **EasyMDE Instances:** Standard WYSIWYG/Markdown editors attached to the Spanish and English textareas.
* **Gemini Copilot Trigger:** The “Full-Document AI Copilot” chat and its quick prompts in the editor; it revises the article that is already open.
* **Model Execution:** Calls `aiModel.generateContent(...)` (the `generateAiContent` callable) with the shared brand-voice and markdown-only visual prompts re-exported from `functions/src/blogContract.ts`, plus optional live research queries.
* **Injection:** The returned markdown is applied to the active EasyMDE editor after review, with undo available.

> **New drafts use one server pipeline.** The “Generate Draft with Gemini” button on
> `/admin/blog` calls the `generateBlogDraft` callable instead of building a prompt in the
> browser. That callable, `scheduledContentEngine` and `scheduledDataJournalism` all call
> `functions/src/blogMachine.ts`: one prompt contract (`blogContract.ts`), one title-length and
> quality gate (`contentQuality.ts`), one internal-link allowlist (`internalLinks.ts`), one
> stock-image registry (`images.ts`) and one saved-draft shape.

---

## 5. App Check & Secret Storage

### App Check

App Check is **ENFORCED** on `firestore.googleapis.com`, `firebaseml.googleapis.com`, `identitytoolkit.googleapis.com` and `places.googleapis.com`.

> **The Firebase console cannot enforce App Check for Cloud Functions.** The console lists only the four services above — `cloudfunctions.googleapis.com` is never among them — so toggling enforcement there has no effect on callables. For Cloud Functions, App Check is enforced **in code**, by passing `enforceAppCheck: true` in each `onCall` options object. All 11 callables currently set it.

Consequences to be aware of:

* **Build-time reads:** enforced Firestore means a Node build cannot read Firestore without a token. CI supplies an App Check **debug token**; locally you must set `APP_CHECK_DEBUG_TOKEN` in `.env` or the build falls back to the client path and can fail. See `docs/05-development-and-deployment.md`.
* **Admin pages cannot be verified on `localhost`** — admin sign-in fails there because App Check cannot be satisfied normally. Verify admin UI on the live domain.
* Admin pages on `localhost` rely on a **debug token**. With `enforceAppCheck` on the callables, an *unregistered* debug token is rejected, so register it in the console before testing callables locally.

### Where secrets live

No API key is read from an `import.meta.env.PUBLIC_*` variable. Astro inlines every `PUBLIC_*` value into the client bundle, which ships it to every visitor.

| Secret | Stored in | Read by |
| :--- | :--- | :--- |
| `pexelsKey` | `settings/admin` + `localStorage.pexels_api_key` | server `images.ts` via `blogMachine.ts` (draft photos) + `getPexelsApiKey()` for the admin editor's image search |
| `unsplashKey` | `settings/admin` + `localStorage.unsplash_access_key` | server `images.ts` via `blogMachine.ts` (draft photos) + `getUnsplashAccessKey()` for the admin editor's image search |
| `geminiKey` | `settings/admin` + `localStorage` | server `ai.ts` fallback when Vertex AI fails + `testGeminiApiKey()` on the Settings page |

> Both key getters check `localStorage` **before** Firestore, and cache in a module-level variable. When rotating a key, clear `localStorage` and hard-reload — otherwise the old key keeps being served and a successful rotation looks like a failure.
>
> `PUBLIC_PEXELS_API_KEY` in `.env` is **dead** — nothing has read it since the keys were removed from the client bundle.
