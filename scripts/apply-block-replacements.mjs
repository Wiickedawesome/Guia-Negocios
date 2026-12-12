/**
 * Apply the hand-written block replacements.
 *
 * There is no conversion logic here on purpose. Every replacement value in
 * `blog-block-replacements.mjs` was written by reading the block. This script
 * only swaps one text range for another, and it refuses to write unless the
 * whole plan is exact.
 *
 * Hard requirements, checked before anything is written:
 *   - every block found in Firestore has a replacement entry
 *   - every replacement entry matches a block that exists
 *   - a `null` replacement means "delete this block"
 *   - the rewritten body contains no raw HTML block, no fence, and no
 *     `rounded-`/`shadow-`/`text-xs` class leakage
 *
 *   node scripts/apply-block-replacements.mjs            # dry run
 *   node scripts/apply-block-replacements.mjs --apply
 */

import { writeFileSync } from 'node:fs';
import {
  FIELDS,
  accessToken,
  blockId,
  loadBlogs,
  splitBody,
} from './blog-blocks.mjs';
import { REPLACEMENTS } from './blog-block-replacements.mjs';

const APPLY = process.argv.includes('--apply');

const LEAK_PATTERNS = [
  { name: 'raw div/table/section', re: /^\s*<(div|table|section|figure|aside)\b/im },
  { name: 'svg', re: /<svg\b/i },
  { name: 'rounded-*', re: /rounded-(?:full|xl|2xl|lg|md|sm|r-)/ },
  { name: 'shadow-*', re: /\bshadow-(?:sm|md|lg|xl|xs|2xs)\b/ },
  { name: 'text-xs', re: /\btext-xs\b/ },
  { name: 'inline style', re: /\bstyle="/ },
  { name: 'bg-gradient', re: /\bbg-gradient-/ },
  { name: 'hex class', re: /bg-\[#/ },
  { name: 'box drawing', re: /[┌┐└┘├┤┬┴┼─━═│║╔╗╚╝]/ },
  { name: 'ascii box', re: /^\s*\+-{3,}\+\s*$/m },
];

const token = accessToken();
const blogs = (await loadBlogs(token)).filter((blog) => blog.status === 'Published');

/* ---------------------------------------------------------------- */
/* 1. Collect blocks and validate the plan covers them exactly       */
/* ---------------------------------------------------------------- */

const found = [];
for (const blog of blogs) {
  for (const field of FIELDS) {
    const body = blog[field] ?? '';
    if (!body.trim()) continue;
    const segments = splitBody(body);
    let ordinal = 0;
    for (const segment of segments) {
      if (segment.kind !== 'html') continue;
      ordinal += 1;
      found.push({ id: blockId(blog.slugEs, field, ordinal), blog, field, segment });
    }
  }
}

const missing = found.filter((block) => !(block.id in REPLACEMENTS));
const extra = Object.keys(REPLACEMENTS).filter((id) => !found.some((block) => block.id === id));

if (missing.length || extra.length) {
  console.error('PLAN DOES NOT MATCH CONTENT — nothing written.\n');
  for (const block of missing) console.error(`  missing replacement: ${block.id}`);
  for (const id of extra) console.error(`  replacement for a block that does not exist: ${id}`);
  process.exit(1);
}

/* ---------------------------------------------------------------- */
/* 2. Build the rewritten bodies                                     */
/* ---------------------------------------------------------------- */

const byDoc = new Map();

for (const block of found) {
  const key = block.blog.id;
  if (!byDoc.has(key)) byDoc.set(key, { blog: block.blog, fields: new Map() });
  const entry = byDoc.get(key);
  if (!entry.fields.has(block.field)) entry.fields.set(block.field, []);
  entry.fields.get(block.field).push(block);
}

const updates = [];
const report = [];

for (const { blog, fields } of byDoc.values()) {
  const payload = {};

  for (const [field, blocks] of fields) {
    const body = blog[field] ?? '';
    const segments = splitBody(body);
    const parts = [];
    let cursor = 0;
    let ordinal = 0;

    for (const segment of segments) {
      if (segment.kind !== 'html') {
        parts.push(segment.text);
        continue;
      }
      ordinal += 1;
      const id = blockId(blog.slugEs, field, ordinal);
      const replacement = REPLACEMENTS[id];
      const start = body.indexOf(segment.text, cursor);
      if (start === -1) throw new Error(`could not locate ${id} in ${field}`);
      cursor = start + segment.text.length;
      parts.push(replacement === null ? '' : replacement.replace(/\s*$/, ''));
    }

    const next = parts
      .join('\n\n')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    // The hero already renders the article title as the single <h1>. A leading
    // markdown H1 in the body repeats it verbatim under the hero.
    const withoutTitleEcho = next.replace(/^#\s+(.+?)\s*(?:\n|$)/, '');
    if (withoutTitleEcho !== next) {
      report.push(`dropped title echo in ${blog.slugEs} ${field}: "${next.match(/^#\s+(.+)/)?.[1] ?? ''}"`);
    }
    const cleaned = withoutTitleEcho.trim();

    for (const pattern of LEAK_PATTERNS) {
      if (pattern.re.test(cleaned)) {
        throw new Error(`${id.split('::')[0]} ${field}: leftover ${pattern.name}`);
      }
    }
    if (cleaned.includes('```')) throw new Error(`${id.split('::')[0]} ${field}: leftover fenced block`);

    payload[field] = cleaned;
    report.push(`\n${'='.repeat(78)}\n${blog.slugEs} — ${field}\n${'='.repeat(78)}\n${cleaned}\n`);
  }

  updates.push({ blog, payload });
}

/* ---------------------------------------------------------------- */
/* 3. Report                                                         */
/* ---------------------------------------------------------------- */

const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

console.log(`${found.length} block(s) across ${updates.length} document(s).`);
for (const { blog, payload } of updates) {
  const counts = Object.entries(payload)
    .map(([field, text]) => `${field}=${wordCount(text)}w`)
    .join('  ');
  console.log(`  ${blog.slugEs}  ${counts}`);
}

writeFileSync('/tmp/replaced-bodies.txt', report.join('\n'));
console.log('\nFull rewritten bodies: /tmp/replaced-bodies.txt');

if (!APPLY) {
  console.log('Dry run — nothing written. Re-run with --apply.');
  process.exit(0);
}

for (const { blog, payload } of updates) {
  const mask = Object.keys(payload).map((field) => `updateMask.fieldPaths=${field}`).join('&');
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/guianegocios-prod/databases/(default)/documents/blogs/${blog.id}?${mask}`,
    {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        fields: Object.fromEntries(
          Object.entries(payload).map(([field, text]) => [field, { stringValue: text }]),
        ),
      }),
    },
  );
  if (!res.ok) throw new Error(`PATCH ${blog.id} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  console.log(`written: ${blog.slugEs}`);
}
