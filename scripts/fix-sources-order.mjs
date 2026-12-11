/**
 * Move the official-sources section to the end of each article and drop
 * duplicates.
 *
 * Why this exists: an earlier repair appended a sources section without
 * checking for an existing one worded differently ("Fuentes y Referencias
 * Oficiales" vs "Fuentes Oficiales y Recursos Consultados"), so three posts
 * ended up with two. It also appended new sections AFTER the sources block,
 * leaving sources stranded in the middle of the article.
 *
 *   node scripts/fix-sources-order.mjs            # dry run
 *   node scripts/fix-sources-order.mjs --apply
 */

import { execFileSync } from 'node:child_process';
import { isSourcesHeading } from '../functions/lib/contentQuality.js';

const PROJECT = 'guianegocios-prod';
const APPLY = process.argv.includes('--apply');

/**
 * The sources-heading definition lives in contentQuality.ts and is imported,
 * not re-declared. Three different narrow regexes is how three posts ended up
 * with two sources sections each.
 */
const H2 = /^##\s+/;

function accessToken() {
  return execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
}

function decode(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decode);
  if ('mapValue' in value) {
    return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([k, v]) => [k, decode(v)]));
  }
  return undefined;
}

async function listBlogs(token) {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/blogs?pageSize=300`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Firestore ${res.status}: ${await res.text()}`);
  const body = await res.json();
  return (body.documents ?? []).map((doc) => {
    const out = { id: doc.name.split('/').pop() };
    for (const [key, value] of Object.entries(doc.fields ?? {})) out[key] = decode(value);
    return out;
  });
}

/**
 * Cut every sources block out of the body, return the surviving block and the
 * body without any of them.
 */
function extractSources(body) {
  const lines = body.split('\n');
  const ranges = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (!isSourcesHeading(lines[i])) continue;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (H2.test(lines[j])) { end = j; break; }
    }
    ranges.push({ start: i, end });
    i = end - 1;
  }

  if (!ranges.length) return { body, block: null, removed: 0 };

  const blocks = ranges.map((r) => lines.slice(r.start, r.end).join('\n').trim());
  const survivors = lines.filter((_, idx) => !ranges.some((r) => idx >= r.start && idx < r.end));
  return {
    body: survivors.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd(),
    block: blocks[0],
    removed: ranges.length - 1,
  };
}

const token = accessToken();
const blogs = (await listBlogs(token)).filter((b) => b.status === 'Published');

let changed = 0;
for (const blog of blogs) {
  const updates = {};

  for (const [field, lang] of [['contentEs', 'es'], ['contentEn', 'en']]) {
    const body = blog[field] ?? '';
    if (!body) continue;

    const { body: stripped, block, removed } = extractSources(body);
    if (!block) {
      console.log(`${blog.slugEs} ${lang}: NO sources section — needs adding`);
      continue;
    }

    const rebuilt = `${stripped}\n\n${block}\n`;
    if (rebuilt === body) continue;

    updates[field] = rebuilt;
    if (removed) console.log(`${blog.slugEs} ${lang}: removed ${removed} duplicate sources block(s)`);
    console.log(`${blog.slugEs} ${lang}: sources moved to end`);
  }

  if (!Object.keys(updates).length) continue;
  changed += 1;

  if (APPLY) {
    const mask = Object.keys(updates).map((f) => `updateMask.fieldPaths=${f}`).join('&');
    const payload = {
      fields: Object.fromEntries(Object.entries(updates).map(([k, v]) => [k, { stringValue: v }])),
    };
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/blogs/${blog.id}?${mask}`,
      {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) throw new Error(`PATCH ${blog.id} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

console.log(`\n${APPLY ? 'Patched' : 'Would patch'} ${changed} post(s).`);
if (!APPLY) console.log('Dry run. Re-run with --apply to write.');
