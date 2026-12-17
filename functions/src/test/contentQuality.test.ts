/**
 * Prompt-quality gate tests for src/contentQuality.ts.
 *
 * These are the assertions that would have caught defects we found by reading
 * published output instead: a 414-word article passing as finished, blue hex
 * codes from a stale palette token, invented internal links, a service price.
 *
 * Run: npm test   (node --test, no extra dependency)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
// Compiled to lib/test/, so the module under test is one level up.
import { auditArticle, countWords, titleLengthIssues, TITLE_MAX_LENGTH, WORD_MIN } from '../contentQuality.js';

/** A body that passes every check, so failures below are the thing under test. */
function validArticle(words = WORD_MIN + 200): string {
  const filler = 'El registro se realiza ante la Secretaria de Estado de Tennessee.';
  // Trim before splitting: an untrimmed sentence yields a trailing empty entry
  // and silently under-counts, which made the fixture itself fall short.
  const perRepeat = filler.trim().split(/\s+/).length;
  const repeats = Math.ceil(words / perRepeat);
  return [
    '## Respuesta directa',
    'Una LLC se forma presentando los Artículos de Organización.',
    filler.repeat(repeats).replace(/\./g, '. '),
    '![descripción](IMG_SLOT_1)',
    '![descripción](IMG_SLOT_2)',
    '## Fuentes Oficiales y Recursos Consultados',
    '- [IRS](https://www.irs.gov)',
    '[Contacto](/es/contact/)',
  ].join('\n\n');
}

test('countWords ignores HTML tags, code fences and markdown punctuation', () => {
  const words = countWords('## Title\n\n**bold** <div class="x">card</div>\n\n```\ncode here\n```');
  assert.equal(words, 3, 'title, bold, card — nothing from the tag attributes or the fence');
});

test('a well-formed article produces no violations', () => {
  const audit = auditArticle(validArticle(), { expectImageSlots: true });
  assert.deepEqual(audit.violations, []);
  assert.equal(audit.meetsLength, true);
});

test('REGRESSION: a 414-word stub fails the length floor', () => {
  // This is the measured size of the shortest published post.
  const audit = auditArticle(validArticle(414), { expectImageSlots: true });
  assert.equal(audit.meetsLength, false);
  assert.ok(audit.violations.some((v) => v.startsWith('length:')), 'must report the shortfall');
});

test('REGRESSION: off-palette colours are rejected', () => {
  // BRAND_DESIGN_TOKENS once defined blue as an approved accent and the model copied it.
  const audit = auditArticle(`${validArticle()}\nEl color de marca es #2563EB.`, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('#2563EB')));
});

test('palette-locked colours pass', () => {
  const audit = auditArticle(`${validArticle()}\nEl color de marca es #1B4E2B.`, { expectImageSlots: true });
  assert.deepEqual(audit.violations, []);
});

test('REGRESSION: an invented internal link is rejected', () => {
  const audit = auditArticle(`${validArticle()}\n[Guía](/es/blog/invented-slug/)`, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('not in allowlist')));
});

test('a link that IS in the allowlist passes', () => {
  const audit = auditArticle(`${validArticle()}\n[Guía](/es/blog/real-slug/)`, { expectImageSlots: true, allowedInternalPaths: ['/es/blog/real-slug/'] });
  assert.deepEqual(audit.violations, []);
});

test('REGRESSION: a service price is flagged but a state fee is not', () => {
  const priced = auditArticle(`${validArticle()}\nNuestro paquete cuesta $1,499.`, { expectImageSlots: true });
  assert.ok(priced.violations.some((v) => v.startsWith('possible published price')));

  const stateFee = auditArticle(
    `${validArticle()}\nLa tarifa del estado de Tennessee es $300 y el IRS no la cobra.`,
    { expectImageSlots: true },
  );
  assert.deepEqual(stateFee.violations, []);
});

test('REGRESSION: a third-party bank fee is not one of our prices', () => {
  // Verbatim shape of a real article comparing business bank accounts. The
  // first version of the gate flagged 9 of these because "desde" appears in
  // ordinary Spanish prose about minimum balances.
  const audit = auditArticle(
    `${validArticle()}\n**First Horizon Bank** - Cuentas comerciales desde $0 de saldo mínimo. Tarifas mensuales: $0-$15 según tipo de cuenta.`,
    { expectImageSlots: true },
  );
  assert.deepEqual(audit.violations, []);
});

test('neutral greys and whites are not palette violations', () => {
  // Greys, whites and blacks are legitimate; only real chroma is a violation.
  // Flagging neutrals made the gate unusable on actual articles.
  const audit = auditArticle(
    `${validArticle()}\nEl borde es #CBD5E1 y el fondo #FFFFFF.`,
    { expectImageSlots: true },
  );
  assert.deepEqual(audit.violations, []);
});

test('REGRESSION: a missing official-sources section is reported', () => {
  const body = validArticle().replace('## Fuentes Oficiales y Recursos Consultados', '## Otra sección');
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('official-sources')));
});

test('REGRESSION: sections appended after the sources block are flagged', () => {
  // Exactly what shipped to production: a repair appended new H2 sections to
  // the end, leaving the sources block stranded in the middle of the article.
  const body = `${validArticle()}\n## Sección añadida después\n\nContenido nuevo.`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('not the last H2')));
});

test('REGRESSION: a duplicate sources section is flagged', () => {
  // The narrow "## Fuentes Oficiales" check missed an article whose existing
  // heading was "Fuentes y Referencias Oficiales", so a second block was added.
  const body = `${validArticle()}\n## Fuentes y Referencias Oficiales\n\n- [IRS](https://www.irs.gov)`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('exactly one')));
});

test('REGRESSION: ASCII diagrams outside a code fence are flagged', () => {
  // The renderer used to have no fence support, so these glyphs became literal
  // paragraphs and table cells. Outside a fence they are always a defect.
  const body = `${validArticle()}\n[Búsqueda de Local]\n        ├─► Uso Permitido ──► [Certificado]`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('ASCII-diagram')));
});

test('REGRESSION: ASCII diagrams inside a code fence are flagged', () => {
  // Fence support stopped these glyphs becoming literal paragraphs, but the
  // fence itself renders as monospace typewriter art. Diagrams belong in prose
  // or a markdown table, so a fenced diagram is now a defect in its own right.
  const body = `${validArticle()}\n\`\`\`\n[Búsqueda de Local]\n        ├─► Uso Permitido\n\`\`\``;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('inside a code fence')));
});

test('REGRESSION: a markdown H1 in the body repeats the title and is flagged', () => {
  // The hero renders the page's only <h1>. A body H1 printed the title a
  // second time under the hero, on every article.
  const body = `# Licencia comercial en Knoxville\n\n${validArticle()}`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('repeats the title as an H1')));
});

test('REGRESSION: an unbalanced code fence is flagged', () => {
  const body = `${validArticle()}\n\`\`\`\nunterminated block`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('unbalanced code fences')));
});

test('image slot count must be exactly two', () => {
  const oneSlot = validArticle().replace('![descripción](IMG_SLOT_2)', '');
  const audit = auditArticle(oneSlot, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.startsWith('image slots')));
});

// The 119 blocks that had to be rewritten by hand out of all 12 published posts
// were exactly this shape: a Tailwind card, pill badge or inline SVG written
// straight into markdown. Prose containing "<p" is not a block, so the rule
// anchors at the start of a line and requires a real tag.
test('REGRESSION: a raw HTML card in the body is flagged', () => {
  const body = `${validArticle()}\n<div class="my-8 p-6 bg-white border rounded-2xl shadow-sm">x</div>`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(audit.violations.some((v) => v.includes('raw HTML block')));
});

test('a sentence that merely starts with a less-than sign is not flagged', () => {
  const body = `${validArticle()}\n<por ejemplo, el plazo es de 60 días.`;
  const audit = auditArticle(body, { expectImageSlots: true });
  assert.ok(!audit.violations.some((v) => v.includes('raw HTML block')));
});

test('REGRESSION: titles over the stored budget are flagged', () => {
  // The draft "Cómo Configurar su Perfil de Negocio en Google: Guía Estratégica
  // de Marketing y Reseñas" stored 87 chars → 103 rendered with the suffix.
  const longEs = 'Cómo Configurar su Perfil de Negocio en Google: Guía Estratégica de Marketing y Reseñas';
  const issues = titleLengthIssues(longEs, 'How to Set Up Your Google Business Profile: Strategic Guide for Marketing and Reviews');
  assert.equal(issues.length, 2);
  assert.ok(issues.join(' ').includes(`max ${TITLE_MAX_LENGTH}`));
});

test('titles inside the stored budget pass', () => {
  assert.deepEqual(titleLengthIssues('Cómo Configurar su Perfil de Negocio en Google', 'Set Up Your Google Business Profile'), []);
});

test('empty and too-short titles are flagged', () => {
  assert.ok(titleLengthIssues('', 'Valid English title here').some((v) => v.includes('empty')));
  assert.ok(titleLengthIssues('Corto', 'Valid English title here').some((v) => v.includes('min')));
});

test('REGRESSION: more than one blockquote callout is flagged', () => {
  const one = auditArticle(`${validArticle()}\n> **Atención:** una advertencia.`, { expectImageSlots: true });
  assert.deepEqual(one.violations, []);
  const two = auditArticle(`${validArticle()}\n> **Atención:** una advertencia.\n\n> *Nota editorial:* otra nota.`, { expectImageSlots: true });
  assert.ok(two.violations.some((v) => v.includes('blockquote callouts')));
});

test('REGRESSION: more than one horizontal rule is flagged', () => {
  const one = auditArticle(`${validArticle()}\n\n---\n\nMás texto.`, { expectImageSlots: true });
  assert.deepEqual(one.violations, []);
  const two = auditArticle(`${validArticle()}\n\n---\n\nMás texto.\n\n---\n\nFin.`, { expectImageSlots: true });
  assert.ok(two.violations.some((v) => v.includes('horizontal rules')));
});
