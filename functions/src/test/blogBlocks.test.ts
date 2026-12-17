import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_SPECS,
  MIN_BLOCKS_PER_ARTICLE,
  extractBlockNames,
  findBlockSpec,
  parseBlockDirective,
  repairBlogBlocks,
} from '../blogBlocks.js';
import { renderBlogBlock } from '../blogBlocksHtml.js';
import { auditArticle, WORD_MIN } from '../contentQuality.js';
import { getVisualBlocksPrompt } from '../blogContract.js';

const FILLER = 'El registro se realiza ante la Secretaria de Estado de Tennessee.';

function articleWith(blocks: string[]): string {
  const words = WORD_MIN + 200;
  const perRepeat = FILLER.trim().split(/\s+/).length;
  const repeats = Math.ceil(words / perRepeat);
  const parts: string[] = ['## Respuesta directa', FILLER.repeat(repeats).replace(/\./g, '. ')];
  blocks.forEach((block, index) => {
    parts.push(block);
    if (index < blocks.length - 1) {
      parts.push(`Párrafo de análisis ${index + 1} con texto suficiente para separar los bloques visuales.`);
    }
  });
  parts.push(
    '![descripción](IMG_SLOT_1)',
    '![descripción](IMG_SLOT_2)',
    '## Fuentes Oficiales y Recursos Consultados',
    '- [IRS](https://www.irs.gov)',
    '[Contacto](/es/contact/)',
  );
  return parts.join('\n\n');
}

const VALID_BLOCKS: Array<{ block: string; prose: string }> = [
  { block: ':::stat-row[Tarifas]\n$300 | Tarifa estatal | tn.gov\n$0 | EIN en línea | irs.gov\n:::', prose: 'Dato y porcentaje de ejemplo con texto suficiente.' },
  { block: ':::steps\n**Reúna los documentos:** | pida el formulario en la oficina estatal.\n**Presente la solicitud:** | entregue todo en ventanilla.\n:::', prose: 'Explicación en prosa entre bloques para separar.' },
  { block: ':::myth-fact\nUn EIN cuesta dinero | El EIN es gratuito ante el IRS.\nDebe renovarse cada año | El EIN no vence nunca.\n:::', prose: 'Otro párrafo de análisis antes del siguiente bloque.' },
  { block: ':::key-takeaway\nRevise los plazos antes de presentar su solicitud.\nGuarde el número de confirmación oficial.\n:::', prose: '' },
];

test('catalog has the full block set with unique names and valid specs', () => {
  const names = BLOCK_SPECS.map((spec) => spec.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length >= 31, `expected at least 31 blocks, found ${names.length}`);
  for (const spec of BLOCK_SPECS) {
    assert.ok(spec.fields.length >= 1);
    assert.ok(spec.minRows >= 1 && spec.maxRows >= spec.minRows);
    assert.ok(findBlockSpec(spec.name));
  }
  assert.equal(findBlockSpec('not-a-block'), undefined);
});

test('parseBlockDirective accepts a valid stat-row', () => {
  const result = parseBlockDirective('stat-row', 'Tarifas', [
    '$300 | Tarifa estatal | tn.gov',
    '$0 | EIN en línea | irs.gov',
  ]);
  assert.deepEqual(result.issues, []);
  assert.equal(result.block?.title, 'Tarifas');
  assert.equal(result.block?.rows.length, 2);
});

test('parseBlockDirective reports unknown blocks, bad row counts, enums and URLs', () => {
  assert.ok(parseBlockDirective('made-up', '', ['x']).issues[0]?.includes('unknown visual block'));
  const short = parseBlockDirective('versus', '', ['Solo una fila | resumen | detalle']);
  assert.ok(short.issues.some((issue) => issue.includes('expected 2-2 rows')));
  const checklist = parseBlockDirective('checklist', '', ['quizas | texto', 'yes | texto']);
  assert.ok(checklist.issues.some((issue) => issue.includes('must be one of yes, no')));
  const fees = parseBlockDirective('bar-compare', '', ['150 | alto | fuente', '50 | medio | fuente']);
  assert.ok(fees.issues.some((issue) => issue.includes('between 0 and 100')));
  const source = parseBlockDirective('source-card', '', ['IRS | no-es-url']);
  assert.ok(source.issues.some((issue) => issue.includes('full http(s) link')));
});

test('parseBlockDirective reports wrong field counts and pads rows for rendering', () => {
  const result = parseBlockDirective('stat-row', '', ['$300 | solo dos campos', '$0 | etiqueta | irs.gov']);
  assert.ok(result.issues.some((issue) => issue.includes('pipe-separated fields')));
  assert.equal(result.block?.rows[0]?.length, 3);
  assert.equal(result.block?.rows[0]?.[2], '');
});

test('extractBlockNames lists unique block names and skips fenced code', () => {
  const markdown = [
    ':::', // stray closing fence ignored
    ':::stat-row',
    'a | b | c',
    ':::',
    '```',
    ':::timeline',
    '```',
    ':::steps',
    'x | y',
    ':::',
  ].join('\n');
  assert.deepEqual(extractBlockNames(markdown), ['stat-row', 'steps']);
});

test('renderBlogBlock renders a block and escapes model text', () => {
  const html = renderBlogBlock('stat-row', 'Tarifas', ['$300 | Tarifa | tn.gov', '$0 | EIN | irs.gov']);
  assert.ok(html.includes('Tarifas'));
  assert.ok(html.includes('$300'));
  assert.ok(html.includes('tn.gov'));

  const withIcon = renderBlogBlock('source-card', '', ['IRS | https://www.irs.gov']);
  assert.ok(withIcon.includes('<svg'));

  const unsafe = renderBlogBlock('steps', '', ['<script>alert(1)</script> | detalle', 'B | y']);
  assert.ok(!unsafe.includes('<script>'));
  assert.ok(unsafe.includes('&lt;script&gt;'));

  assert.equal(renderBlogBlock('made-up', '', ['x']), '');
});

test('renderBlogBlock draws every catalog block without throwing', () => {
  const samples: Record<string, string[]> = {
    'stat-row': ['1 | a | s', '2 | b | s'],
    'stat-hero': ['1 | a | s'],
    'bar-compare': ['40 | a | s', '60 | b | s'],
    'before-after': ['antes | 1 | a', 'despues | 2 | b'],
    'fee-breakdown': ['a | $1 | s', 'b | $2 | s'],
    steps: ['a | b', 'c | d'],
    timeline: ['2026 | a | b', '2027 | c | d'],
    flow: ['a | b', 'c | d'],
    checklist: ['yes | a', 'no | b'],
    cycle: ['a | b', 'c | d'],
    calendar: ['ene | a', 'feb | b'],
    versus: ['a | b | c', 'd | e | f'],
    'pros-cons': ['a | b', 'c | d'],
    'myth-fact': ['a | b', 'c | d'],
    quadrant: ['a | b', 'c | d', 'e | f', 'g | h'],
    'decision-path': ['a | b', 'c | d'],
    'term-grid': ['a | b', 'c | d'],
    'acronym-breakdown': ['E | a', 'I | b'],
    'key-takeaway': ['a', 'b'],
    'glossary-list': ['a | b', 'c | d'],
    'mockup-search': ['a | https://x.com | b'],
    'mockup-browser': ['a | b'],
    'mockup-phone': ['a | b'],
    'mockup-document': ['a | b'],
    'mockup-card': ['a | b'],
    'mockup-map': ['a | b'],
    callout: ['warning | texto'],
    pullquote: ['cita | autor'],
    'source-card': ['IRS | https://www.irs.gov'],
    'do-dont': ['bien | mal', 'otro | malo'],
    'icon-strip': ['shield | a | b', 'clock | c | d'],
  };
  for (const spec of BLOCK_SPECS) {
    const rows = samples[spec.name];
    assert.ok(rows, `missing renderer sample for ${spec.name}`);
    const html = renderBlogBlock(spec.name, 'Título', rows);
    assert.ok(html.length > 0, `${spec.name} rendered empty`);
  }
});

test('quality gate accepts four distinct blocks across 3+ families', () => {
  const audit = auditArticle(articleWith(VALID_BLOCKS.map((entry) => entry.block)), {
    expectImageSlots: true,
    expectBlocks: true,
  });
  assert.deepEqual(audit.violations, []);
});

test('quality gate requires the minimum block count on fresh drafts', () => {
  const audit = auditArticle(articleWith(VALID_BLOCKS.slice(0, 1).map((entry) => entry.block)), {
    expectImageSlots: true,
    expectBlocks: true,
  });
  assert.ok(audit.violations.some((v) => v.includes(`expected at least ${MIN_BLOCKS_PER_ARTICLE}`)));
});

test('quality gate rejects duplicate types, unknown blocks, bad rows and back-to-back blocks', () => {
  const first = VALID_BLOCKS[0]?.block ?? '';
  const duplicate = articleWith([
    first,
    first,
    VALID_BLOCKS[1]?.block ?? '',
    VALID_BLOCKS[2]?.block ?? '',
  ]);
  const dupAudit = auditArticle(duplicate, { expectImageSlots: true, expectBlocks: true });
  assert.ok(dupAudit.violations.some((v) => v.includes('max 1 of each type')));

  const unknown = articleWith([':::made-up\nfila | otra\n:::', ...VALID_BLOCKS.slice(1).map((entry) => entry.block)]);
  const unknownAudit = auditArticle(unknown, { expectImageSlots: true, expectBlocks: true });
  assert.ok(unknownAudit.violations.some((v) => v.includes('unknown visual block')));

  const badRows = articleWith([
    ':::bar-compare\n150 | alto | tn.gov\n50 | medio | tn.gov\n:::',
    ...VALID_BLOCKS.slice(1).map((entry) => entry.block),
  ]);
  const badAudit = auditArticle(badRows, { expectImageSlots: true, expectBlocks: true });
  assert.ok(badAudit.violations.some((v) => v.includes('between 0 and 100')));

  const stacked = articleWith([
    `${first}\n:::steps\na | b\nc | d\n:::`,
    ...VALID_BLOCKS.slice(2).map((entry) => entry.block),
  ]);
  const stackedAudit = auditArticle(stacked, { expectImageSlots: true, expectBlocks: true });
  assert.ok(stackedAudit.violations.some((v) => v.includes('back-to-back')));
});

test('quality gate counts a :::callout block and a blockquote callout together', () => {
  const markdown = articleWith([
    ':::callout[Atención]\nwarning | No opere sin licencia.\n:::',
    '> **Atención:** otra llamada que no debe existir.',
    ...VALID_BLOCKS.slice(1).map((entry) => entry.block),
  ]);
  const audit = auditArticle(markdown, { expectImageSlots: true, expectBlocks: true });
  assert.ok(audit.violations.some((v) => v.startsWith('callouts:')));
});

test('visual-block prompt carries the catalog and the avoid list', () => {
  const prompt = getVisualBlocksPrompt(['stat-row', 'timeline']);
  assert.ok(prompt.includes(':::stat-row'));
  assert.ok(prompt.includes(':::icon-strip'));
  assert.ok(prompt.includes('DO NOT REPEAT'));
  assert.ok(prompt.includes('stat-row, timeline'));
});

test('REGRESSION: repair removes ASCII code fences and records the fix', () => {
  const markdown = [
    'Intro paragraph.',
    '```',
    'Architecture:',
    '├── Primary Category',
    '└── Hours',
    '```',
    'After paragraph.',
  ].join('\n');
  const { markdown: repaired, repairs } = repairBlogBlocks(markdown);
  assert.ok(!repaired.includes('├'));
  assert.ok(!repaired.includes('```'));
  assert.ok(repaired.includes('Intro paragraph.'));
  assert.ok(repaired.includes('After paragraph.'));
  assert.ok(repairs.some((note) => note.includes('ASCII diagram')));
});

test('REGRESSION: repair gives a bare-row callout its tone (from the title)', () => {
  const markdown = [
    ':::callout[trap]',
    'Do not stuff keywords into the business title.',
    'Keep the legal name on signage.',
    ':::',
  ].join('\n');
  const { markdown: repaired, repairs } = repairBlogBlocks(markdown);
  assert.ok(repaired.includes(':::callout'));
  assert.ok(!repaired.includes('[trap]'));
  assert.ok(repaired.includes('trap | Do not stuff keywords into the business title.'));
  assert.deepEqual(auditArticle(repaired).violations.filter((v) => v.includes('callout')), []);
  assert.ok(repairs.some((note) => note.includes('tone')));
});

test('REGRESSION: repair drops a second callout when a blockquote callout exists', () => {
  const markdown = [
    '> **Warning:** first callout.',
    '',
    ':::callout[warning]',
    'warning | second callout.',
    ':::',
  ].join('\n');
  const { markdown: repaired, repairs } = repairBlogBlocks(markdown);
  assert.ok(repaired.includes('> **Warning:** first callout.'));
  assert.ok(!repaired.includes(':::callout'));
  assert.ok(repaired.includes('warning | second callout.'));
  assert.ok(repairs.some((note) => note.includes('extra :::callout')));
});

test('REGRESSION: repair flattens a source-card inside the official-sources section to bullets', () => {
  const markdown = [
    '## Deprecated section',
    '',
    ':::source-card',
    'IRS | https://www.irs.gov',
    'SBA | https://www.sba.gov',
    ':::',
    '',
    '## Fuentes Oficiales y Recursos Consultados',
    '',
    ':::source-card[Recursos oficiales]',
    'IRS | https://www.irs.gov',
    'SBA | https://www.sba.gov',
    ':::',
  ].join('\n');
  const { markdown: repaired, repairs } = repairBlogBlocks(markdown);
  assert.ok(repaired.includes('## Deprecated section\n\n:::source-card'));
  const tail = repaired.slice(repaired.indexOf('## Fuentes Oficiales'));
  assert.ok(!tail.includes(':::'));
  assert.ok(tail.includes('- [IRS](https://www.irs.gov)'));
  assert.ok(repairs.some((note) => note.includes('official-sources section')));
});

test('repair unwraps unknown and malformed blocks and keeps valid ones', () => {
  const markdown = [
    ':::invented',
    'some prose',
    ':::',
    '',
    ':::bar-compare',
    '150 | wrong | tn.gov',
    '40 | ok | tn.gov',
    ':::',
    '',
    ':::steps',
    'Step one | First detail.',
    'Step two | Second detail.',
    ':::',
  ].join('\n');
  const { markdown: repaired, repairs } = repairBlogBlocks(markdown);
  assert.ok(!repaired.includes(':::invented'));
  assert.ok(repaired.includes('some prose'));
  assert.ok(!repaired.includes(':::bar-compare'));
  assert.ok(repaired.includes(':::steps'));
  assert.ok(repairs.some((note) => note.includes('unknown visual block')));
  assert.ok(repairs.some((note) => note.includes('malformed')));
});

test('quality gate rejects a visual block inside the official-sources section', () => {
  const markdown = [
    ...VALID_BLOCKS.map((entry) => entry.block),
    '## Fuentes Oficiales y Recursos Consultados',
    '',
    ':::source-card',
    'IRS | https://www.irs.gov',
    ':::',
  ].join('\n\n');
  const audit = auditArticle(markdown, { expectImageSlots: true, expectBlocks: true });
  assert.ok(audit.violations.some((v) => v.includes('inside the official-sources section')));
});

