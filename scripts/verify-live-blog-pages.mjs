/**
 * Verify every live blog URL, not just the ones that were reported broken.
 *
 * Runs against https://guianegocios.net after a deploy, because a clean `dist/`
 * only proves what was built — the earlier repair was "verified" locally while
 * three live pages were visibly wrong.
 *
 *   node scripts/verify-live-blog-pages.mjs
 */

const ORIGIN = 'https://guianegocios.net';

/** Same definition as isSourcesHeading() in functions/src/contentQuality.ts. */
function isSourcesHeading(text) {
  const t = String(text).toLowerCase();
  if (/\b(fuentes|referencias)\b/.test(t)) return true;
  if (/(official|authoritative)\s+(sources?|references?|resources?)/.test(t)) return true;
  if (/recursos?\s+oficiales/.test(t)) return true;
  return /^(sources?|references?|resources?)\b/.test(t);
}

const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Extract <div class="blog-content">…</div> by counting open/close depth. */
function extractBlogContent(html) {
  const marker = html.indexOf('<div class="blog-content">');
  if (marker === -1) return null;
  const innerStart = html.indexOf('>', marker) + 1;

  let depth = 1;
  let i = innerStart;
  while (i < html.length && depth > 0) {
    const nextOpen = html.indexOf('<div', i);
    const nextClose = html.indexOf('</div>', i);
    if (nextClose === -1) break;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      i = nextOpen + 4;
    } else {
      depth -= 1;
      if (depth === 0) return html.slice(innerStart, nextClose);
      i = nextClose + 6;
    }
  }
  return html.slice(innerStart);
}

// Discover the URL set from the live sitemap so nothing is missed.
const sitemapRes = await fetch(`${ORIGIN}/sitemap-0.xml`);
if (!sitemapRes.ok) throw new Error(`sitemap ${sitemapRes.status}`);
const sitemap = await sitemapRes.text();
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
  .map((m) => m[1])
  .filter((u) => /\/blog\/[^/]+\/$/.test(u) && !/\/blog\/view\//.test(u));

console.log(`${urls.length} blog URLs from the live sitemap\n`);

let failures = 0;
let checked = 0;

for (const url of urls) {
  const res = await fetch(url);
  const html = await res.text();
  const issues = [];

  if (res.status !== 200) issues.push(`HTTP ${res.status}`);

  const body = extractBlogContent(html);
  if (body === null) {
    issues.push('no blog-content container');
  } else {
    const strayFence = (body.match(/```/g) || []).length;
    if (strayFence) issues.push(`${strayFence} stray fence marker(s)`);

    const withoutPre = body.replace(/<pre[\s\S]*?<\/pre>/g, '');
    const art = (withoutPre.match(/[├└│┌┐┘┬┴┼─►←↑↓]/g) || []).length;
    if (art) issues.push(`${art} ASCII glyph(s) outside a code block`);

    const h2s = [...body.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => strip(m[1]));
    const src = h2s.map((h, i) => (isSourcesHeading(h) ? i : -1)).filter((i) => i >= 0);
    if (src.length === 0) issues.push('no sources section');
    if (src.length > 1) issues.push(`${src.length} sources sections`);
    if (src.length === 1 && src[0] !== h2s.length - 1) {
      issues.push(`sources is ${src[0] + 1}/${h2s.length}, not last`);
    }

    const seen = new Map();
    for (const h of h2s) seen.set(h, (seen.get(h) ?? 0) + 1);
    for (const [h, n] of seen) if (n > 1) issues.push(`duplicate H2 "${h}"`);

    const literalLinks = (body.match(/\[[^\]]+\]\([^)]+\)/g) || []).length;
    if (literalLinks) issues.push(`${literalLinks} unparsed [link](url)`);

    const words = strip(body).split(/\s+/).filter(Boolean).length;
    if (words < 500) issues.push(`only ${words} visible words`);
  }

  checked += 1;
  if (issues.length) {
    failures += issues.length;
    console.log(`FAIL ${url.replace(ORIGIN, '')}`);
    for (const issue of issues) console.log(`  - ${issue}`);
  }
}

console.log(`\n${checked} live pages checked, ${failures} problem(s).`);
if (failures > 0) process.exitCode = 1;
