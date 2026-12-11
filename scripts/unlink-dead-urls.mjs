/**
 * Unlink every external URL that returns 404, keeping the anchor text.
 *
 * The AI extension pass was told not to write external links; it wrote ~30.
 * Five of them 404, which is exactly the failure mode the "no invented URLs"
 * rule exists to prevent. This converts a dead `[text](url)` into plain `text`
 * and unwraps `<a href="url">text</a>` to `text`, so the sentence survives and
 * the dead link does not.
 *
 *   node scripts/unlink-dead-urls.mjs            # dry run
 *   node scripts/unlink-dead-urls.mjs --apply
 */

import { execFileSync } from 'node:child_process';

const PROJECT = 'guianegocios-prod';
const APPLY = process.argv.includes('--apply');
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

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

/** 404/410 = the page does not exist. 403 = bot block, do not touch. */
async function isDead(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': UA } });
    return res.status === 404 || res.status === 410;
  } catch {
    return false;
  }
}

const token = accessToken();
const blogs = (await listBlogs(token)).filter((b) => b.status === 'Published');

const externalOf = (body) => {
  const found = new Set();
  for (const match of body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) found.add(match[1]);
  for (const match of body.matchAll(/href="(https?:\/\/[^"]+)"/g)) found.add(match[1]);
  return found;
};

const all = new Set();
for (const blog of blogs) {
  for (const field of ['contentEs', 'contentEn']) {
    for (const url of externalOf(blog[field] ?? '')) all.add(url);
  }
}

console.log(`Checking ${all.size} external URLs...`);
const dead = new Set();
for (const url of all) {
  if (await isDead(url)) {
    dead.add(url);
    console.log(`  DEAD  ${url}`);
  }
}
console.log(`\n${dead.size} dead of ${all.size}\n`);
if (!dead.size) process.exit(0);

/** `[text](url)` -> `text`; `<a href="url">text</a>` -> `text`. */
function unlink(body) {
  let out = body;
  for (const url of dead) {
    const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\[([^\\]]+)\\]\\(${escaped}\\)`, 'g'), '$1');
    out = out.replace(new RegExp(`<a\\s[^>]*href="${escaped}"[^>]*>([\\s\\S]*?)</a>`, 'gi'), '$1');
  }
  return out;
}

let written = 0;
for (const blog of blogs) {
  const updates = {};
  for (const field of ['contentEs', 'contentEn']) {
    const body = blog[field] ?? '';
    if (!body) continue;
    const fixed = unlink(body);
    if (fixed !== body) updates[field] = fixed;
  }
  if (!Object.keys(updates).length) continue;

  const remaining = Object.entries(updates)
    .flatMap(([, body]) => [...externalOf(body)].filter((u) => dead.has(u))).length;
  if (remaining) {
    console.log(`${blog.slugEs}: STILL has ${remaining} dead link(s) — pattern not matched`);
    continue;
  }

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
    console.log(`${blog.slugEs}: unlinked in ${Object.keys(updates).join(', ')}`);
    written += 1;
  } else {
    console.log(`${blog.slugEs}: would unlink in ${Object.keys(updates).join(', ')}`);
  }
}

console.log(`\n${APPLY ? 'Patched' : 'Would patch'} ${written || 0} doc(s).`);
if (!APPLY) console.log('Dry run. Re-run with --apply to write.');
