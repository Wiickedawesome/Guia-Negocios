/**
 * Diagnose structural defects in published blog content.
 *
 * Written after appending AI sections to live posts broke three of them:
 * unbalanced code fences rendered as literal <p>```</p>, ASCII flow diagrams
 * spilled out as paragraphs, tables lost their rows, and a second
 * "sources" section was appended under an article that already had one
 * worded differently.
 *
 *   node scripts/diagnose-posts.mjs
 */

import { execFileSync } from 'node:child_process';
import { isSourcesHeading } from '../functions/lib/contentQuality.js';

const PROJECT = 'guianegocios-prod';

function accessToken() {
  return execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
}

function decode(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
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

const SOURCES_HEADING = /^##\s+.*\b(fuentes|referencias|official sources|sources|references)\b/i;
const ASCII_ART = /[├└│┌┐┘┬┴┼─►←↑↓]/;

/** Every structural problem this content can have, per language body. */
function diagnose(body) {
  const lines = body.split('\n');
  const problems = [];

  let fences = 0;
  let openAt = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*```/.test(lines[i])) {
      fences += 1;
      openAt = fences % 2 === 1 ? i : -1;
    }
  }
  if (fences % 2 === 1) {
    problems.push(`unbalanced code fences: ${fences} marker lines, block opened at line ${openAt + 1} never closed`);
  }

  const sourcesAt = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isSourcesHeading(lines[i])) sourcesAt.push(i + 1);
  }
  if (sourcesAt.length > 1) {
    problems.push(`${sourcesAt.length} sources sections at lines ${sourcesAt.join(', ')}`);
  }
  if (sourcesAt.length === 1) {
    const headingsAfter = lines
      .slice(sourcesAt[0])
      .filter((line) => /^##\s+/.test(line)).length;
    if (headingsAfter > 0) {
      problems.push(`sources section at line ${sourcesAt[0]} is not last: ${headingsAfter} H2(s) follow it`);
    }
  }

  // ASCII flow diagrams must live inside a fence; outside one they render as
  // literal pipe characters and arrows in a <p>.
  let inFence = false;
  const strayArt = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*```/.test(lines[i])) { inFence = !inFence; continue; }
    if (!inFence && ASCII_ART.test(lines[i])) strayArt.push(i + 1);
  }
  if (strayArt.length) {
    problems.push(`${strayArt.length} ASCII-art line(s) outside a code fence (lines ${strayArt.slice(0, 6).join(', ')}${strayArt.length > 6 ? '…' : ''})`);
  }

  // A GFM table needs a delimiter row. A header row with no delimiter renders
  // as plain text and the body rows become stray paragraphs. Fenced code is
  // excluded: ASCII diagrams legitimately contain pipe characters.
  let insideFence = false;
  const proseLines = lines.filter((line) => {
    if (/^\s*```/.test(line)) { insideFence = !insideFence; return false; }
    return !insideFence;
  });
  const tableRows = proseLines.filter((line) => /^\s*\|.*\|\s*$/.test(line)).length;
  const delimiters = proseLines.filter((line) => /^\s*\|[\s:|-]+\|\s*$/.test(line)).length;
  if (tableRows > 0 && delimiters === 0) {
    problems.push(`${tableRows} table row(s) but no delimiter row — table will not render`);
  }

  const emptyParagraphs = lines.filter((line) => /^\s*```\s*$/.test(line)).length;
  if (emptyParagraphs && fences % 2 === 1) {
    problems.push('lone ``` lines will each render as their own paragraph');
  }

  return problems;
}

const token = accessToken();
const blogs = (await listBlogs(token)).filter((b) => b.status === 'Published');

let total = 0;
for (const blog of blogs) {
  for (const [field, lang] of [['contentEs', 'es'], ['contentEn', 'en']]) {
    const body = blog[field] ?? '';
    if (!body) continue;
    const problems = diagnose(body);
    if (!problems.length) continue;
    total += problems.length;
    console.log(`\n${blog.slugEs} [${lang}]`);
    for (const problem of problems) console.log(`  - ${problem}`);
  }
}

console.log(`\n${total} structural problem(s) across ${blogs.length} published posts.`);
