/**
 * Audit every published blog post against the content quality gate, and
 * optionally back the collection up first.
 *
 *   node scripts/audit-published-posts.mjs            # measure only
 *   node scripts/audit-published-posts.mjs --backup   # measure + write a backup
 *
 * Read-only apart from the optional backup. Uses the gcloud access token so no
 * service-account key has to be created.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { auditArticle, countWords } from '../functions/lib/contentQuality.js';

const PROJECT = 'guianegocios-prod';
const BACKUP_DIR = `${process.env.HOME}/guianegocios-backups`;

function accessToken() {
  return execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
}

async function listBlogs() {
  const token = accessToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/blogs?pageSize=300`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`Firestore ${res.status}: ${await res.text()}`);
  const body = await res.json();
  return (body.documents ?? []).map(toDoc);
}

/** Flatten the Firestore REST value encoding into plain JS. */
function toDoc(doc) {
  const out = { id: doc.name.split('/').pop(), raw: doc };
  for (const [key, value] of Object.entries(doc.fields ?? {})) {
    out[key] = decode(value);
  }
  return out;
}

function decode(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decode);
  if ('mapValue' in value) {
    return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([k, v]) => [k, decode(v)]));
  }
  return undefined;
}

const blogs = await listBlogs();
const published = blogs.filter((b) => b.status === 'Published');

if (process.argv.includes('--backup')) {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const path = `${BACKUP_DIR}/blogs-pre-wordcount-${stamp}.json`;
  writeFileSync(path, JSON.stringify(blogs, null, 2));
  console.log(`Backup written: ${path} (${blogs.length} docs)\n`);
}

// Only the paths that actually exist on the site may be linked to. Kept in sync
// with STATIC_SITE_PATHS in src/utils/internal-links.ts — omitting the static
// pages made /es/services look like a broken link when it is a real page.
const STATIC_PATHS = [
  '/',
  '/es/services/',
  '/es/about/',
  '/es/blog/',
  '/es/contact/',
  '/es/faq/',
  '/en/services/',
  '/en/about/',
  '/en/blog/',
  '/en/contact/',
  '/en/faq/',
];
const allowed = new Set(STATIC_PATHS);
for (const blog of published) {
  if (blog.slugEs) allowed.add(`/es/blog/${blog.slugEs}/`);
  if (blog.slugEn) allowed.add(`/en/blog/${blog.slugEn}/`);
}

let total = 0;
const rows = [];
for (const blog of published.sort((a, b) => (a.slugEs ?? '').localeCompare(b.slugEs ?? ''))) {
  const es = auditArticle(blog.contentEs ?? '', { allowedInternalPaths: allowed });
  const en = auditArticle(blog.contentEn ?? '', { allowedInternalPaths: allowed });
  const issues = [
    ...es.violations.map((v) => `es: ${v}`),
    ...en.violations.map((v) => `en: ${v}`),
  ];
  total += issues.length;
  rows.push({ blog, es, en, issues });
  console.log(
    `${(blog.slugEs ?? blog.id).padEnd(56)} es ${String(es.words).padStart(5)} en ${String(en.words).padStart(5)}  ${issues.length} issue(s)`,
  );
  for (const issue of issues) console.log(`    - ${issue}`);
}

const shortEs = rows.filter((r) => r.es.words < 2000).length;
const shortEn = rows.filter((r) => r.en.words < 2000).length;
const avgEs = Math.round(rows.reduce((n, r) => n + r.es.words, 0) / rows.length);
const avgEn = Math.round(rows.reduce((n, r) => n + r.en.words, 0) / rows.length);

console.log(`\n${published.length} published posts, ${total} total issues.`);
console.log(`avg es ${avgEs} / en ${avgEn} · under 2000: es ${shortEs} / en ${shortEn}`);
console.log(`total words: ${rows.reduce((n, r) => n + r.es.words + r.en.words, 0)}`);
