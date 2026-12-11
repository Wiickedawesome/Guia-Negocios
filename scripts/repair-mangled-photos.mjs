#!/usr/bin/env node
/**
 * One-shot repair for the four posts whose image fields were mangled when
 * `dedupe-stock-photos.mjs --apply` substituted the photo ID instead of the
 * whole URL (producing `https://images.unsplash.com/8962452?…`).
 *
 * Rebuilds each field from the pre-change backup, replacing the old Unsplash
 * URL with the full Pexels URL for the id that the broken value reveals.
 *
 * Verify HTTP 200 on every rebuilt URL before writing. Dry run by default.
 *
 *   GOOGLE_TOKEN=$(gcloud auth print-access-token) \
 *     node scripts/repair-mangled-photos.mjs <backup.json> [--apply]
 */

import { readFileSync } from 'node:fs';

const PROJECT = 'guianegocios-prod';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const APPLY = process.argv.includes('--apply');
const BACKUP_PATH = process.argv[2];
const TOKEN = process.env.GOOGLE_TOKEN;

if (!TOKEN || !BACKUP_PATH || BACKUP_PATH.startsWith('--')) {
  console.error('Usage: GOOGLE_TOKEN=… node scripts/repair-mangled-photos.mjs <backup.json> [--apply]');
  process.exit(1);
}

const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const MANGLED = /https:\/\/images\.unsplash\.com\/(\d+)\?[^)"\s]*/g;
const OLD_PHOTO = 'photo-1454165804606-c3d57bc86b40';

function pexelsUrlFor(id) {
  return `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&fit=crop&h=627&w=1200`;
}

async function main() {
  const backups = JSON.parse(readFileSync(BACKUP_PATH, 'utf8'));

  for (const entry of backups) {
    const docId = entry.docId;
    const live = await (await fetch(`${BASE}/blogs/${docId}`, { headers })).json();
    const liveFields = live.fields || {};
    const fields = {};
    const mask = [];

    for (const [field, value] of Object.entries(entry.data)) {
      const original = value?.stringValue;
      if (typeof original !== 'string') continue;

      const current = liveFields[field]?.stringValue ?? '';
      const ids = [...current.matchAll(MANGLED)].map((m) => m[1]);
      if (ids.length === 0) continue;

      const [id] = ids;
      const rebuilt = pexelsUrlFor(id);
      const check = await fetch(rebuilt, { method: 'HEAD' });
      if (!check.ok) {
        console.error(`  !! ${rebuilt} returned HTTP ${check.status} — skipping ${docId}.${field}`);
        continue;
      }

      // Restore from the backup, then swap the old Unsplash URL for the new one.
      const oldToken = new RegExp(`https://images\\.unsplash\\.com/${OLD_PHOTO}[^)\\s"]*`, 'g');
      const next = original.replace(oldToken, rebuilt);
      if (!next.includes(rebuilt)) {
        console.error(`  !! backup for ${docId}.${field} had no replaceable URL — skipping`);
        continue;
      }

      fields[field] = { stringValue: next };
      mask.push(`updateMask.fieldPaths=${field}`);
      console.log(`${docId}.${field}  ->  ${rebuilt}`);
    }

    if (mask.length === 0) {
      console.log(`${docId}: nothing to repair`);
      continue;
    }
    if (!APPLY) continue;

    const res = await fetch(`${BASE}/blogs/${docId}?${mask.join('&')}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields }),
    });
    console.log(res.ok ? `  repaired ${docId}` : `  FAILED ${docId}: HTTP ${res.status}`);
  }

  if (!APPLY) console.log('\nDRY RUN — nothing written. Re-run with --apply.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
