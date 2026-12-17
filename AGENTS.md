## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Documentation

Full documentation: https://docs.astro.build

**Repo-specific docs live in `docs/`** — read `docs/00-AI-AGENT-GUIDE.md` first, then
`docs/04-firebase-and-cms.md` (Firestore collections, App Check, secret storage) and
`docs/05-development-and-deployment.md` (build credentials, deploy).

## Project invariants

- **The design system is `docs/03-styling-and-i18n.md` §1 — read it before building or restyling any page.**
  It is editorial: flat surfaces, hairline dividers, no glassmorphism, no card shadows, no hover lift,
  no pill badges, no gradient hero washes. Buttons are **always** `rounded-full`; `rounded-[2.5rem]` is
  only for the four service tier cards; everything else is square. Shadows have three exceptions only —
  the tier cards, `drop-shadow-*` on the decorative logo and blog `<h1>`, and the mobile-menu overlay.
  Any new page, blog post, landing page or service guide must follow it, and a change that contradicts
  it must update it in the same commit.
- **Blog and landing-page bodies are markdown only** — no HTML, no SVG, no fenced ASCII art, no body
  `<h1>`. `contentQuality.ts` enforces it (`HTML_BLOCK`, `fencedArt`) and every generation surface must
  state it; see `docs/03-styling-and-i18n.md` §1.8. Never run `scripts/generate-infographics.mjs` — it
  re-injects the banned HTML.
- **New pages:** copy the left-aligned 7xl hero from that doc, render `<Header slot="header" />` and
  `<Footer slot="footer" />`, keep the 32px gutter, and ship both locales together. If the slug differs
  between locales, pass `altPath` to `<Header>` as well as `<BaseLayout>` — the header does not inherit it.
- **Blog listing paginates at 10/page, statically.** Page 1 is `/es/blog/` + `/en/blog/`; deeper pages
  are `src/pages/{es,en}/blog/page/[page].astro` (`BLOG_PAGE_SIZE` in `src/utils/blog.ts`), excluded from
  the sitemap and 404 beyond the last page. Both locales render the one shared `src/components/blog/BlogListing.astro`
  (+ `BlogCard`, `BlogPagination`) from a build-time JSON index — no Firestore fetch at runtime; do not
  re-add the old client hydration. Filtering (category chips + search) runs client-side over that index
  and hides pagination while active. Every post should carry a `category` key (`llc`, `impuestos`,
  `licencias`, `contabilidad`, `banca-credito`, `marketing`, `primeros-pasos` — `functions/src/blogCategories.ts`);
  a post without one falls back to its first keyword badge. See `docs/02` and `docs/06` (2026-12-17).
- **`main` is the deploy source.** CI (`.github/workflows/firebase-hosting-merge.yml`) deploys hosting on push to `main`. A manual `npx firebase deploy --only hosting` deploys whatever branch is checked out, which is how production once ran a redesign branch that `main` did not contain — merged and resolved 2026-11-06. Keep `main` the source of truth; do not hand-deploy a side branch to production.
- **Locales:** Spanish home is served at `/`; Spanish **subpages** live under `/es/*` (e.g.
  `/es/services/`, `/es/faq/`), English under `/en/*`. Only `/es` and `/es/` themselves 301 to `/`,
  and the unprefixed `/services/`, `/about/`, `/blog/`, `/faq/` 301 to their `/es/...` equivalents.
  All intentional — do not "fix" it, and do not assume every `/es/*` path redirects.
- **Do not dedupe `seoSchemas` by keyword.** Two writers used different document-id schemes, so
  every keyword has two documents: the backfill script slugifies spaces to hyphens, while
  `scheduledAeoInjector` left spaces intact because of a broken `/\\s+/g` regex (that function has
  since been removed). The pairs look like duplicates but hold *different* questions. Collapsing
  them silently deletes content from the homepage. Attempted and reverted twice.
- **App Check is enforced on the callable Cloud Functions in code**, via
  `enforceAppCheck: true`. The Firebase console cannot enforce it for Cloud Functions.
- **Never read an API key from `import.meta.env.PUBLIC_*`** — Astro inlines those into
  the client bundle. Keys come from `settings/admin` in Firestore.
- **Admin pages may not work on `localhost`** (App Check). Verify admin UI on the live
  domain.
- **Never publish service prices** — no dollar amounts, fee tables, or per-tier pricing
  anywhere (site, blog, landing pages). Pricing is discussed only in consultations.
- **Never render unsourced outcome statistics** (success %, revenue multiples) in copy or
  visuals unless the number is verifiable and sourced.

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
- When generating or updating blog posts, ensure that each post uses a unique cover image (e.g., from Pexels or Unsplash) to avoid repeated images across the blog.
