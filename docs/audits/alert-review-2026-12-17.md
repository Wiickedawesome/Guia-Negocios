# Alert Review — DMARC, Sitemaps, GCP, GitHub — 2026-12-17

Read-only review (all values measured this session). No production config changed.

## DMARC / email DNS — healthy

| record | value | status |
|---|---|---|
| `_dmarc` TXT | `v=DMARC1; p=quarantine; rua=mailto:info@guianegocios.net; fo=1` | present on `8.8.8.8` and `1.1.1.1` |
| SPF | `v=spf1 include:_spf.google.com ~all` | present |
| DKIM | `google._domainkey` 2048-bit key | present |
| CAA | `0 issue "pki.goog"` | present |

## Sitemaps (GSC Sitemaps API) — healthy

- 2 sitemaps: `sitemap-index.xml` (last downloaded 2026-12-15) and `sitemap-0.xml` (2026-12-17 06:12 UTC).
- `errors: 0`, `warnings: 0`, `isPending: false` on both.
- Live `sitemap-0.xml` now lists **46** URLs (GSC's last fetch recorded 44 — the 2 new ones
  arrived with a later deploy). Live XML is byte-identical in URL set to `dist/sitemap-0.xml`.
- All **46/46** URLs returned HTTP 200 (checked in parallel, bounded).

## GCP — clean

- `severity>=ERROR` log read, 7 days: only 4 entries, all from 2026-12-11 (the old API-key
  restriction attempts) — nothing since.
- Alerting policy `guianegocios.net is down` **enabled**; uptime check `guianegocios.net home` present.
- **13/13** Cloud Scheduler jobs `ENABLED` (SEO agent Mon–Sun, content engine, data journalism,
  link outreach, verify backlinks, site-wide audit).

## GitHub alerts — 4 open, all false positives, all dismissed 2026-12-17

| # | type | location | assessment |
|---|---|---|---|
| 10 | CodeQL `js/incomplete-url-substring-sanitization` (warning) | `scripts/repair-published-posts.mjs:159` | `haystack.includes('irs.gov')` is a topic-relevance keyword filter, not a security boundary |
| 11 | same | `scripts/repair-published-posts.mjs:160` | same filter |
| 12 | same | `functions/src/test/blogBlocks.test.ts:106` | test assertion on rendered heading text |
| 3 | Secret scanning `Google API Key` | `src/lib/firebase.ts` | public Firebase web API key by design (ships in client bundle); hash matches `src/lib/firebase.ts` |

Result after dismissal: open CodeQL **0**, secret scanning **0**, Dependabot **0**.

## Deploy state at session close

- `git status` clean; `HEAD == origin/main == 7b0ddfc`.
- Latest Hosting CI run `50142680474` for `7b0ddfc`: **success** (2026-12-17 19:49Z).
- Admin dark-mode fix live: CSS `color-scheme:dark` + 62 `:not(#canvas *)` dark rules; pre-paint
  admin dark init on `/admin/login/`; chart listener and EasyMDE dark styles present.
- Functions unchanged this session (hosting-only commits).
