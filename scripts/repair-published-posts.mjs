/**
 * Repair published posts against the content quality gate.
 *
 * Three independent passes, all dry-run unless --apply is passed:
 *
 *   --palette   rewrite non-brand hex values to the nearest brand colour
 *   --sources   append the official-sources section when it is missing
 *   --extend    ask Vertex for NEW sections when a language is under the floor
 *
 *   node scripts/repair-published-posts.mjs --palette --sources
 *   node scripts/repair-published-posts.mjs --palette --sources --extend --apply
 *
 * Writes only contentEs / contentEn, via updateMask, so no other field is
 * touched. Run scripts/audit-published-posts.mjs --backup first.
 */

import { execFileSync } from 'node:child_process';
import { auditArticle, isSourcesHeading } from '../functions/lib/contentQuality.js';

const PROJECT = 'guianegocios-prod';
const LOCATION = 'global';
const MODEL = 'gemini-3.7-flash';
const APPLY = process.argv.includes('--apply');

/** Where each off-palette colour is sent. Chosen for visual role, not distance. */
const COLOUR_MAP = new Map([
  ['#2563EB', '#1B4E2B'], // brand-adjacent blue accent -> green
  ['#3B82F6', '#1B4E2B'], // lighter blue accent -> green
  ['#0284C7', '#1A2E35'], // sky blue -> charcoal
  ['#1D4ED8', '#1B4E2B'],
  ['#7C3AED', '#1B4E2B'], // violet -> green
  ['#8B5CF6', '#1B4E2B'],
  ['#16A34A', '#1B4E2B'], // non-brand green -> brand green
  ['#22C55E', '#1B4E2B'],
  ['#FFD966', '#F0C850'], // off-brand yellow -> brand gold
  ['#FDE047', '#F0C850'],
  ['#DC2626', '#D92D3C'], // off-brand red -> brand red
  ['#B91C1C', '#D92D3C'],
  ['#7F1D1D', '#1A2E35'], // dark red -> charcoal
  ['#FECACA', '#F2F7F4'], // light red wash -> soft mint
  ['#FEE2E2', '#F2F7F4'],
  ['#FEF2F2', '#F2F7F4'],
  ['#BBF7D0', '#F2F7F4'], // light green wash -> soft mint
  ['#DCFCE7', '#F2F7F4'],
  ['#166534', '#1B4E2B'], // dark green -> brand green
  ['#15803D', '#1B4E2B'],
  ['#059669', '#1B4E2B'],
  ['#14532D', '#1A2E35'], // darkest green -> charcoal
  ['#2D4A5E', '#1A2E35'], // slate blue -> charcoal
  ['#FEF3C7', '#F2F7F4'], // light amber wash -> soft mint
  ['#FDE68A', '#F2F7F4'],
  ['#D97706', '#F0C850'], // amber -> brand gold
  ['#B45309', '#F0C850'],
  ['#92400E', '#1A2E35'], // brown -> charcoal
  ['#78350F', '#1A2E35'],
]);

const SOURCES = {
  es: {
    heading: '## Fuentes Oficiales y Recursos Consultados',
    intro:
      'Consulte siempre la fuente oficial antes de presentar un trámite, porque los requisitos y las tarifas cambian cada año:',
    links: [
      '- [Servicio de Rentas Internas (IRS)](https://www.irs.gov) — formularios, números de identificación y guías tributarias.',
      '- [Secretaría de Estado de Tennessee](https://sos.tn.gov) — registro de empresas, licencias y renovaciones anuales.',
      '- [Administración de Pequeños Negocios (SBA)](https://www.sba.gov) — financiamiento, contratación federal y planificación.',
      '- [Departamento de Ingresos de Tennessee](https://www.tn.gov/revenue.html) — impuesto sobre ventas, licencias y obligaciones estatales.',
    ],
  },
  en: {
    heading: '## Official Sources & Authoritative References',
    intro:
      'Always confirm with the official source before filing, because requirements and fees change every year:',
    links: [
      '- [Internal Revenue Service (IRS)](https://www.irs.gov) — forms, taxpayer identification numbers and tax guidance.',
      '- [Tennessee Secretary of State](https://sos.tn.gov) — business registration, licenses and annual renewals.',
      '- [Small Business Administration (SBA)](https://www.sba.gov) — financing, federal contracting and planning.',
      '- [Tennessee Department of Revenue](https://www.tn.gov/revenue.html) — sales tax, licenses and state obligations.',
    ],
  },
};

const STATIC_PATHS = [
  '/', '/es/services/', '/es/about/', '/es/blog/', '/es/contact/', '/es/faq/',
  '/en/services/', '/en/about/', '/en/blog/', '/en/contact/', '/en/faq/',
];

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

/** Put extra sections immediately before the sources block, never after it. */
function insertBeforeSources(body, extra) {
  const addition = extra.trim();
  if (!addition) return body;
  const lines = body.split('\n');
  const at = lines.findIndex(isSourcesHeading);
  if (at === -1) return `${body.trimEnd()}\n\n${addition}\n`;
  const head = lines.slice(0, at).join('\n').trimEnd();
  const tail = lines.slice(at).join('\n').trimEnd();
  return `${head}\n\n${addition}\n\n${tail}\n`;
}

/** Fix every non-brand hex in one language body. */
function fixPalette(body) {
  const changes = [];
  const fixed = body.replace(/#[0-9A-Fa-f]{6}\b/g, (hex) => {
    const target = COLOUR_MAP.get(hex.toUpperCase());
    if (!target) return hex;
    changes.push(`${hex} -> ${target}`);
    return target;
  });
  return { body: fixed, changes };
}

/**
 * Sources headings come from the shared definition in contentQuality.ts.
 * A local copy of this test is how three posts got two sources sections.
 */

/** Append the official-sources section if the article has no such H2. */
function addSources(body, lang, title) {
  const spec = SOURCES[lang];
  if (body.split('\n').some(isSourcesHeading)) {
    return { body, added: false };
  }
  // Only append the sources that the topic can plausibly cite, so a marketing
  // post does not carry four unrelated government links.
  const relevant = spec.links.filter((link) => {
    const haystack = `${title} ${link}`.toLowerCase();
    if (haystack.includes('irs.gov')) return /tax|impuesto|ein|itin|credit|crédito|deduc|filing|declar/i.test(title);
    if (haystack.includes('sos.tn.gov')) return /llc|business|negocio|registr|licen|entity|entidad/i.test(title);
    if (haystack.includes('tn.gov/revenue')) return /sales|venta|tax|impuesto|licen/i.test(title);
    return true;
  });
  const picked = relevant.length >= 2 ? relevant : spec.links;
  const section = `\n\n${spec.heading}\n\n${spec.intro}\n\n${picked.join('\n')}\n`;
  return { body: `${body.trimEnd()}${section}`, added: true };
}

/** Ask Vertex for new H2 sections that add facts not already in the article. */
async function extend(token, { body, lang, title, keyword }) {
  const current = auditArticle(body).words;
  // Measured: one section averages ~260 words. Ask for the number of sections
  // the actual deficit needs, not a fixed minimum — the first run requested 10
  // for an 854-word post and landed at 3,479, uncomfortably close to the top of
  // the range.
  const target = 2500;
  const wordsPerSection = 260;
  const missing = Math.max(target - current, 250);
  const sections = Math.max(1, Math.ceil(missing / wordsPerSection));
  const languageSpec = lang === 'es'
    ? 'Write in SPANISH, addressing the reader as "usted".'
    : 'Write in native ENGLISH, not a translation.';

  const prompt = `You are extending an existing article so it reaches an editorial length floor.

TOPIC: ${title}
TARGET KEYWORD: ${keyword}
${languageSpec}

The article is currently ${current} words. Add roughly ${sections} NEW "## " sections that would add ${missing}+ words.

HARD RULES:
- Output ONLY the new markdown sections to append. No preamble, no code fences, no restating the article.
- Every section must carry a fact that does NOT already appear above: a form number, a deadline, a dollar amount that comes from an official source, a step sequence, or a worked example.
- Never invent a statistic, a percentage, a fee or a URL. If unsure of a figure, describe the rule without the number.
- Do not write any internal link. Do not write any external URL or hyperlink of any kind.
- Do NOT draw ASCII diagrams with box characters (|, +, -, >). They render as broken paragraphs and table cells. If a diagram is needed, write an HTML/CSS card with the brand palette instead.
- Do not add a sources/references section — the article already has one.
- If you write HTML, use only #1B4E2B, #F0C850, #1A2E35, #F2F7F4, #1E2A2F, #D92D3C and neutral slate/white.
- Do not repeat the introduction or the conclusion. Do not add a sources section.
- Never state or imply a price for our own services.

EXISTING ARTICLE HEADINGS:
${[...body.matchAll(/^##\s+(.+)$/gm)].map((m) => `- ${m[1]}`).join('\n') || '(none)'}

EXISTING ARTICLE:
${body}`;

  const res = await fetch(
    `https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 12288 },
      }),
    },
  );
  if (!res.ok) throw new Error(`Vertex ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  const candidate = json.candidates?.[0];
  const finish = candidate?.finishReason ?? 'UNKNOWN';
  const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
  if (!text) throw new Error(`Vertex returned no text (finishReason ${finish})`);
  if (finish !== 'STOP') throw new Error(`Vertex stopped early: ${finish}`);
  return text.replace(/^```(?:markdown)?\s*/i, '').replace(/```\s*$/, '').trim();
}

async function patch(token, id, fields) {
  const mask = Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join('&');
  const body = {
    fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])),
  };
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/blogs/${id}?${mask}`,
    {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new Error(`PATCH ${id} ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

const token = accessToken();
const blogs = (await listBlogs(token)).filter((b) => b.status === 'Published');
const allowed = new Set(STATIC_PATHS);
for (const blog of blogs) {
  if (blog.slugEs) allowed.add(`/es/blog/${blog.slugEs}/`);
  if (blog.slugEn) allowed.add(`/en/blog/${blog.slugEn}/`);
}

const wantPalette = process.argv.includes('--palette');
const wantSources = process.argv.includes('--sources');
const wantExtend = process.argv.includes('--extend');
/** --only <fragment> limits the run to posts whose Spanish slug matches. */
const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex === -1 ? null : (process.argv[onlyIndex + 1] ?? null);

let patched = 0;
let totalChanges = 0;

for (const blog of blogs) {
  if (only && !(blog.slugEs ?? '').includes(only)) continue;
  const updates = {};

  for (const lang of ['es', 'en']) {
    const field = lang === 'es' ? 'contentEs' : 'contentEn';
    let body = blog[field] ?? '';
    if (!body) continue;
    const before = body;

    if (wantPalette) {
      const result = fixPalette(body);
      body = result.body;
      if (result.changes.length) {
        console.log(`  ${blog.slugEs} ${lang} palette: ${[...new Set(result.changes)].join(', ')}`);
      }
    }

    if (wantSources) {
      const title = (lang === 'es' ? blog.titleEs : blog.titleEn) ?? blog.titleEn ?? '';
      const result = addSources(body, lang, title);
      if (result.added) {
        body = result.body;
        console.log(`  ${blog.slugEs} ${lang} sources: appended`);
      }
    }

    if (wantExtend) {
      const words = auditArticle(body).words;
      if (words < 2000) {
        console.log(`  ${blog.slugEs} ${lang} extend: ${words} words, requesting new sections`);
        const extra = await extend(token, {
          body,
          lang,
          title: (lang === 'es' ? blog.titleEs : blog.titleEn) ?? blog.titleEn ?? '',
          keyword: blog.targetKeyword ?? blog.keywords?.[0] ?? '',
        });
        body = insertBeforeSources(body, extra);
      }
    }

    if (body !== before) updates[field] = body;
  }

  if (!Object.keys(updates).length) continue;

  const after = Object.entries(updates)
    .map(([field, body]) => {
      const lang = field === 'contentEs' ? 'es' : 'en';
      const audit = auditArticle(body, { allowedInternalPaths: allowed });
      return `${lang} ${audit.words}w/${audit.violations.length}v`;
    })
    .join(' ');

  if (APPLY) {
    await patch(token, blog.id, updates);
    console.log(`${blog.slugEs}: WRITTEN (${after})`);
    patched += 1;
  } else {
    console.log(`${blog.slugEs}: would write (${after})`);
  }
  totalChanges += 1;
}

console.log(
  `\n${APPLY ? 'Patched' : 'Would patch'} ${totalChanges} post(s) in ${patched || 0} write(s).`,
);
if (!APPLY) console.log('Dry run. Re-run with --apply to write.');
