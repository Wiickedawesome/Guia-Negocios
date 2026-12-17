/**
 * Assign the `category` field on published blog posts (blog listing filter).
 *
 * Dry-run by default; pass --apply to write. Every changed document's previous
 * field values are backed up to ~/guianegocios-backups/ before any write.
 * Uses the Firestore REST API with the local gcloud access token.
 *
 *   node scripts/set-blog-categories.mjs
 *   node scripts/set-blog-categories.mjs --apply
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROJECT = 'guianegocios-prod';
const APPLY = process.argv.includes('--apply');

// Keys must match functions/src/blogCategories.ts BLOG_CATEGORIES.
const CATEGORY_BY_SLUG = {
  'como-abrir-llc-estados-unidos-sin-ssn': 'llc',
  'como-iniciar-llc-knoxville': 'llc',
  'impuesto-sobre-ventas-tennessee': 'impuestos',
  'itin-creditos-impuestos-negocios': 'impuestos',
  'importancia-de-numero-ein': 'impuestos',
  'licencia-comercial-knoxville-guia-paso-a-paso': 'licencias',
  'guia-licencia-comercial-condado-knox-tennessee': 'licencias',
  'contabilidad-para-restaurantes-guia-completa': 'contabilidad',
  'cuenta-bancaria-para-negocio-guia-practica': 'banca-credito',
  'como-hacer-credito-para-negocio': 'banca-credito',
  'como-construir-marca-comercial-poderosa': 'marketing',
  'como-configurar-perfil-negocio-google': 'marketing',
  'como-preparar-primera-consulta': 'primeros-pasos',
};

function accessToken() {
  return execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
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

async function patchCategory(token, id, category) {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/blogs/${id}?updateMask.fieldPaths=category`,
    {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fields: { category: { stringValue: category } } }),
    },
  );
  if (!res.ok) throw new Error(`PATCH ${id} ${res.status}: ${await res.text()}`);
}

async function main() {
  const token = accessToken();
  const blogs = (await listBlogs(token)).filter((doc) => doc.status === 'Published');

  const changes = [];
  const unchanged = [];
  const unmatched = [];

  for (const doc of blogs) {
    const slug = doc.slugEs || '';
    const category = CATEGORY_BY_SLUG[slug];
    if (!category) {
      unmatched.push(slug || doc.id);
      continue;
    }
    if (doc.category === category) {
      unchanged.push(slug);
      continue;
    }
    changes.push({ id: doc.id, slugEs: slug, before: doc.category ?? null, after: category });
  }

  console.log(`published=${blogs.length} changes=${changes.length} unchanged=${unchanged.length} unmatched=${unmatched.length}`);
  for (const change of changes) {
    console.log(`  ${change.slugEs}: ${change.before ?? '(none)'} -> ${change.after}`);
  }
  if (unmatched.length > 0) console.log('unmatched slugs:', unmatched.join(', '));

  if (!APPLY) {
    console.log('Dry run — pass --apply to write.');
    return;
  }
  if (changes.length === 0) {
    console.log('Nothing to write.');
    return;
  }

  const backupDir = join(homedir(), 'guianegocios-backups');
  mkdirSync(backupDir, { recursive: true });
  const backupFile = join(backupDir, `blog-categories-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(backupFile, JSON.stringify(changes, null, 2));
  console.log(`backup: ${backupFile}`);

  for (const change of changes) {
    await patchCategory(token, change.id, change.after);
  }
  console.log(`applied ${changes.length} category writes`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
