/**
 * Exhaustive verification of every built blog page.
 *
 * This exists because a previous repair was declared done on the strength of a
 * word count and a build exit code, while three live pages were visibly broken:
 * stray ``` paragraphs, ASCII diagrams rendered as table headers, and the
 * official-sources block stranded mid-article or duplicated.
 *
 * It reads the ACTUAL built HTML, not the source markdown, because the defect
 * was in rendering.
 *
 *   node scripts/verify-built-blog-pages.mjs
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['dist/es/blog', 'dist/en/blog'];
const REPORT = [];
const skipped = [];

/** Same definition as isSourcesHeading() in functions/src/contentQuality.ts. */
function isSourcesHeading(text) {
  const t = String(text).toLowerCase();
  if (/\b(fuentes|referencias)\b/.test(t)) return true;
  if (/(official|authoritative)\s+(sources?|references?|resources?)/.test(t)) return true;
  if (/recursos?\s+oficiales/.test(t)) return true;
  return /^(sources?|references?|resources?)\b/.test(t);
}

const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Return only the contents of <div class="blog-content">…</div>, using real
 * open/close depth counting.
 *
 * A naive "slice to </article>" sweep also picks up the sidebar, where the
 * Tennessee state flag SVG legitimately uses #C60A1D and #FFC400. Scanning that
 * as article content produced a wall of false "off-palette" and div-mismatch
 * findings. Only the article body is ours to police.
 */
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

let pages = 0;
let failures = 0;

for (const root of ROOTS) {
  if (!existsSync(root)) {
    console.error(`MISSING BUILD OUTPUT: ${root}`);
    process.exitCode = 1;
    continue;
  }

  for (const dir of readdirSync(root).sort()) {
    const file = join(root, dir, 'index.html');
    if (!existsSync(file)) continue;

    const html = readFileSync(file, 'utf8');

    // "/blog/view/" is the rewrite target for unknown slugs: an empty shell that
    // client-side JS populates after a Firestore lookup. Its container is
    // <div id="post-html-body" class="blog-content"></div>, so it is checked
    // BEFORE extraction — an empty body is correct there, not a defect.
    if (html.includes('id="post-html-body"')) {
      skipped.push(`${root}/${dir}`);
      continue;
    }

    const body = extractBlogContent(html);
    if (body === null) {
      REPORT.push(`${file}: NO blog-content container`);
      failures += 1;
      continue;
    }

    pages += 1;

    const issues = [];
    const becomes = [];

    // 1. Stray fence markers rendered as paragraphs or text.
    const strayFence = (body.match(/<p[^>]*>\s*```/g) || []).length
      + (body.match(/```/g) || []).length;
    if (strayFence > 0) issues.push(`${strayFence} stray \`\`\` marker(s) in output`);

    // 2. ASCII box glyphs outside a <pre>. Deepest check: strip <pre> blocks,
    //    then look for the glyphs anywhere in what remains.
    const withoutPre = body.replace(/<pre[\s\S]*?<\/pre>/g, '');
    const art = withoutPre.match(/[├└│┌┐┘┬┴┼─►←↑↓]/g) || [];
    if (art.length) issues.push(`${art.length} ASCII-art glyph(s) outside a code block`);

    // 2b. ASCII box art INSIDE a <pre>. Fence support stopped the glyphs
    //     leaking into paragraphs, but the fence itself renders as monospace
    //     typewriter art, which is not editorial content.
    const preFenced = [...body.matchAll(/<pre[^>]*>[\s\S]*?<\/pre>/g)]
      .map((m) => m[0])
      .filter((block) => /[├└│┌┐┘┬┴┼─►←↑↓]/.test(block));
    if (preFenced.length) issues.push(`${preFenced.length} box-drawing diagram(s) inside <pre>`);

    // 2c. Hand-rolled card markup injected into the prose. The template's own
    //     chrome (nav, table of contents, hero image, blockquote style) also
    //     uses Tailwind utilities, so the signature to look for is what only
    //     injected HTML carries: inline style attributes on prose blocks and
    //     gradient washes.
    const inlineStyling = (body.match(/<div[^>]*\bstyle="/g) || []).length;
    if (inlineStyling) issues.push(`${inlineStyling} prose <div> with inline style="" attribute`);
    const gradients = (body.match(/\bbg-gradient-to-/g) || []).length;
    if (gradients) issues.push(`${gradients} gradient background(s) in article body`);

    // 3. Headings: sources present exactly once, and last.
    const h2s = [...body.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => strip(m[1]));

    // 2d. The hero renders the page's only <h1>. A body heading that repeats
    //     the article title prints it a second time under the hero.
    const pageTitle = strip((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [, ''])[1]);
    if (pageTitle) {
      const echo = h2s.findIndex((h) => h.toLowerCase() === pageTitle.toLowerCase());
      if (echo >= 0) issues.push(`H2 #${echo + 1} repeats the page title`);
    }
    const srcIndexes = h2s.map((h, i) => (isSourcesHeading(h) ? i : -1)).filter((i) => i >= 0);
    if (h2s.length === 0) issues.push('no H2 headings at all');
    if (srcIndexes.length === 0) issues.push('no official-sources section');
    if (srcIndexes.length > 1) {
      issues.push(`${srcIndexes.length} sources sections: ${srcIndexes.map((i) => h2s[i]).join(' | ')}`);
    }
    if (srcIndexes.length === 1 && srcIndexes[0] !== h2s.length - 1) {
      const after = h2s.length - 1 - srcIndexes[0];
      issues.push(`sources is heading ${srcIndexes[0] + 1} of ${h2s.length}; ${after} follow it`);
    }

    // 4. Duplicate headings (the AI repeated a section title).
    const seen = new Map();
    for (const h of h2s) seen.set(h, (seen.get(h) ?? 0) + 1);
    for (const [h, n] of seen) if (n > 1) issues.push(`duplicate H2 "${h}" x${n}`);

    // 5. Unclosed/invalid HTML in the content region.
    const openDivs = (body.match(/<div\b/g) || []).length;
    const closeDivs = (body.match(/<\/div>/g) || []).length;
    if (openDivs !== closeDivs) issues.push(`<div> mismatch: ${openDivs} open, ${closeDivs} close`);
    const openPre = (body.match(/<pre\b/g) || []).length;
    const closePre = (body.match(/<\/pre>/g) || []).length;
    if (openPre !== closePre) issues.push(`<pre> mismatch: ${openPre} open, ${closePre} close`);
    const openTables = (body.match(/<table\b/g) || []).length;
    const closeTables = (body.match(/<\/table>/g) || []).length;
    if (openTables !== closeTables) issues.push(`<table> mismatch: ${openTables} open, ${closeTables} close`);

    // 6. Empty headings or empty paragraphs that would show as blank gaps.
    const emptyH = (body.match(/<h[1-6][^>]*>\s*<\/h[1-6]>/g) || []).length;
    if (emptyH) issues.push(`${emptyH} empty heading(s)`);

    // 7. Markdown that failed to parse and leaked through as literal text.
    if (/\*\*[^*]+\*\*/.test(strip(body))) issues.push('unparsed **bold** markers visible');
    if (/!\[[^\]]*\]\([^)]+\)/.test(body)) issues.push('unparsed image markdown visible');
    const literalLinks = (body.match(/\[[^\]]+\]\([^)]+\)/g) || []).length;
    if (literalLinks) issues.push(`${literalLinks} unparsed [link](url) marker(s)`);

    // 8. Body must have real prose, not just components.
    const text = strip(body);
    if (wordCount(text) < 500) issues.push(`only ${wordCount(text)} visible words`);

    // 9. Palette: report any non-brand hex that survived.
    const hexes = new Set((body.match(/#[0-9A-Fa-f]{6}\b/g) || []).map((h) => h.toUpperCase()));
    const BRAND = new Set(['#1B4E2B', '#F0C850', '#1A2E35', '#F2F7F4', '#1E2A2F', '#D92D3C']);
    for (const hex of hexes) {
      if (BRAND.has(hex)) continue;
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      if (Math.max(r, g, b) - Math.min(r, g, b) > 40) issues.push(`off-palette colour ${hex}`);
    }

    if (issues.length) {
      failures += issues.length;
      REPORT.push(`\n${root}/${dir}`);
      for (const issue of issues) REPORT.push(`  - ${issue}`);
    }
    becomes.push(dir);
  }
}

function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

if (REPORT.length) {
  console.log(REPORT.join('\n'));
  console.log(`\n${pages} pages checked, ${failures} problem(s).`);
} else {
  console.log(`${pages} pages checked, 0 problems.`);
}
if (skipped.length) console.log(`Skipped ${skipped.length}: ${skipped.join(', ')}`);

if (failures > 0) process.exitCode = 1;
