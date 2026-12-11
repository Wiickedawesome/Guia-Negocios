#!/usr/bin/env node
/**
 * Replace the most-repeated stock photo across published posts.
 *
 * Measured 2026-12-11: `photo-1454165804606-c3d57bc86b40` appears in 4 of the
 * 12 posts (2 as featuredImage, 2 inside bodies in both languages). Cause was
 * `fetchCoverImage` returning `photos[0]` for near-identical search terms and
 * never consulting the usedImages registry — fixed in functions/src/images.ts.
 * This script repairs the content that was already published.
 *
 * Dry run by default. `--apply` writes. Backs up every touched doc first.
 *
 * Usage:
 *   GOOGLE_TOKEN=$(gcloud auth print-access-token) node scripts/dedupe-stock-photos.mjs
 *   GOOGLE_TOKEN=... node scripts/dedupe-stock-photos.mjs --apply
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROJECT = 'guianegocios-prod';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const REPEATED_PHOTO = 'photo-1454165804606-c3d57bc86b40';
const APPLY = process.argv.includes('--apply');
const TOKEN = process.env.GOOGLE_TOKEN;

if (!TOKEN) {
  console.error('GOOGLE_TOKEN is required (gcloud auth print-access-token).');
  process.exit(1);
}

const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };

/** Replacements are per-document: bilingual twins keep one shared photo. */
const TARGETS = [
  { docId: 'JMA4c868vQHXRLsLh7SU', fields: ['contentEs', 'contentEn'], term: 'llc formation documents knoxville' },
  { docId: 'tD7GXvrwSYS2aYzG7TGr', fields: ['contentEs', 'contentEn'], term: 'sales tax forms accountant desk' },
  { docId: 'PYzLgLPIdFcRpnryVTY7', fields: ['featuredImage'], term: 'employer identification number paperwork' },
  { docId: 'tZVbKmMANzlmymSLuKir', fields: ['featuredImage'], term: 'tax credits family business consultation' },
];

const OFF_TOPIC = /\b(bullfight|bullring|toros|matador|stadium|football|soccer|basketball|concert|festival|parade|landmark|cathedral|castle|sunset|sunrise|beach|mountain|wildlife|animal|flower|food|recipe|wedding|fashion|model)\b/i;

function imageKey(url) {
  const unsplash = url.match(/photo-([a-zA-Z0-9_-]+)/);
  if (unsplash) return unsplash[1];
  const pexels = url.match(/photos\/(\d+)/);
  if (pexels) return `pexels-${pexels[1]}`;
  return url.split('?')[0];
}

function stringField(doc, name) {
  return doc?.fields?.[name]?.stringValue ?? '';
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function loadAllUsedKeys() {
  const used = new Set();
  const collect = (html) => {
    for (const match of String(html || '').matchAll(/https:\/\/(?:images\.unsplash\.com\/photo-[a-zA-Z0-9_-]+|images\.pexels\.com\/photos\/\d+)/g)) {
      used.add(imageKey(match[0]));
    }
  };

  const blogs = await fetchJson(`${BASE}/blogs?pageSize=300`, { headers });
  for (const doc of blogs.documents || []) {
    const featured = stringField(doc, 'featuredImage');
    if (featured) used.add(imageKey(featured));
    collect(stringField(doc, 'contentEs'));
    collect(stringField(doc, 'contentEn'));
  }
  const pages = await fetchJson(`${BASE}/landingPages?pageSize=200`, { headers });
  for (const doc of pages.documents || []) collect(stringField(doc, 'html'));
  const registry = await fetchJson(`${BASE}/usedImages?pageSize=2000`, { headers });
  for (const doc of registry.documents || []) {
    const url = stringField(doc, 'url');
    if (url) used.add(imageKey(url));
    const id = stringField(doc, 'photoId');
    if (id) used.add(id);
  }
  return used;
}

async function pickPhoto(term, used, pexelsKey, unsplashKey) {
  const candidates = [];
  if (pexelsKey) {
    const data = await fetchJson(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(term)}&per_page=30&orientation=landscape`,
      { headers: { Authorization: pexelsKey } },
    ).catch(() => ({ photos: [] }));
    for (const photo of data.photos || []) {
      const url = photo.src?.landscape || photo.src?.large2x || photo.src?.large;
      if (url) candidates.push({ url, alt: photo.alt || term });
    }
  }
  if (candidates.length === 0 && unsplashKey) {
    const data = await fetchJson(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(term)}&per_page=30&orientation=landscape`,
      { headers: { Authorization: `Client-ID ${unsplashKey}` } },
    ).catch(() => ({ results: [] }));
    for (const photo of data.results || []) {
      const base = photo.urls?.regular;
      if (base) candidates.push({ url: `${base}&w=1200&q=80&auto=format&fit=crop`, alt: photo.alt_description || term });
    }
  }
  for (const candidate of candidates) {
    if (OFF_TOPIC.test(candidate.alt)) continue;
    if (used.has(imageKey(candidate.url))) continue;
    return candidate;
  }
  return null;
}

async function main() {
  const settings = await fetchJson(`${BASE}/settings/admin`, { headers });
  const pexelsKey = stringField(settings, 'pexelsKey');
  const unsplashKey = stringField(settings, 'unsplashKey');
  if (!pexelsKey && !unsplashKey) {
    console.error('No stock provider key in settings/admin — aborting.');
    process.exit(1);
  }

  const used = await loadAllUsedKeys();
  const plan = [];
  const backups = [];

  for (const target of TARGETS) {
    const doc = await fetchJson(`${BASE}/blogs/${target.docId}`, { headers });
    const affected = target.fields.filter((field) => stringField(doc, field).includes(REPEATED_PHOTO));
    if (affected.length === 0) {
      console.log(`skip ${target.docId}: already clean`);
      continue;
    }
    const photo = await pickPhoto(target.term, used, pexelsKey, unsplashKey);
    if (!photo) {
      console.error(`NO UNUSED PHOTO for "${target.term}" — leaving ${target.docId} untouched`);
      continue;
    }
    used.add(imageKey(photo.url));
    plan.push({ ...target, fields: affected, oldUrl: REPEATED_PHOTO, newUrl: photo.url, newAlt: photo.alt, doc });
    backups.push({ docId: target.docId, data: doc.fields });
  }

  for (const item of plan) {
    console.log(`\n${item.docId}  [${item.fields.join(', ')}]`);
    console.log(`  old: ${item.oldUrl}`);
    console.log(`  new: ${item.newUrl}`);
    console.log(`  alt: ${item.newAlt}`);
  }

  if (plan.length === 0) {
    console.log('\nNothing to do.');
    return;
  }

  mkdirSync(join(homedir(), 'guianegocios-backups'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = join(homedir(), 'guianegocios-backups', `dedupe-stock-photos-${stamp}.json`);
  writeFileSync(backupPath, JSON.stringify(backups, null, 2));
  console.log(`\nBackup: ${backupPath}`);

  if (!APPLY) {
    console.log('\nDRY RUN — nothing written. Re-run with --apply.');
    return;
  }

  for (const item of plan) {
    const fields = {};
    const mask = [];
    // Replace the WHOLE image URL, not the photo id. Substituting the bare id
    // produced `https://images.unsplash.com/8962452?…`, which is a 404 — the
    // first version of this script shipped that bug and had to be repaired
    // from its own backup. Any `photo-<old-id>` URL becomes the new full URL.
    const oldToken = new RegExp(
      `https://images\\.unsplash\\.com/${REPEATED_PHOTO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^)\\s"]*`,
      'g',
    );
    for (const field of item.fields) {
      const original = stringField(item.doc, field);
      fields[field] = { stringValue: original.replace(oldToken, item.newUrl) };
      mask.push(`updateMask.fieldPaths=${field}`);
    }
    const url = `${BASE}/blogs/${item.docId}?${mask.join('&')}`;
    const res = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ fields }) });
    if (!res.ok) {
      console.error(`FAILED ${item.docId}: HTTP ${res.status} ${await res.text()}`);
      continue;
    }
    await fetch(`${BASE}/usedImages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fields: {
          photoId: { stringValue: imageKey(item.newUrl) },
          url: { stringValue: item.newUrl },
          alt: { stringValue: item.newAlt },
          topic: { stringValue: item.term },
          provider: { stringValue: item.newUrl.includes('pexels') ? 'pexels' : 'unsplash' },
          blogId: { stringValue: item.docId },
          usedAt: { timestampValue: new Date().toISOString() },
        },
      }),
    }).catch(() => {});
    console.log(`updated ${item.docId}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
