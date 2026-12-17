/**
 * Renderer for the controlled blog visual blocks (`functions/src/blogBlocks.ts`).
 *
 * The renderer owns every pixel: flat surfaces, hairline dividers, brand tokens
 * only, no border radius, no shadows. Model-supplied row text is escaped and
 * only the icon name is looked up in this module's own SVG set, so an article
 * can never inject markup, CSS or arbitrary SVG.
 *
 * Bilingual-safe: no default language strings are printed; any visible label
 * comes from the model's optional directive title or the row text.
 */

import { findBlockSpec, parseBlockDirective, type IconName, type ParsedBlock } from "./blogBlocks.js";

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escape then allow only **bold** emphasis inside a field. */
function rich(value: unknown): string {
  return esc(value).replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-brand-dark">$1</strong>');
}

const ICON_PATHS: Record<IconName, string> = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  alert: '<path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  dollar: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M16 10h.01M8 10h.01M8 14h.01M12 14h.01M16 14h.01"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  bulb: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V17h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2Z"/>',
  scale: '<path d="M12 3v18M8 21h8M4 7h16M7 7l-3 7h6L7 7ZM17 7l-3 7h6l-3-7Z"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1Z"/>',
  percent: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  flag: '<path d="M4 22V4M4 4h13l-2 4 2 4H4"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>',
};

function icon(name: string, classes: string): string {
  const paths = ICON_PATHS[name as IconName] ?? ICON_PATHS.info;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${classes}">${paths}</svg>`;
}

function eyebrow(text: string): string {
  return `<p class="text-[0.68rem] font-bold uppercase tracking-[0.22em] text-brand-primary">${esc(text)}</p>`;
}

function blockHeader(title: string): string {
  return `<p class="px-5 pt-4 pb-3 border-b border-slate-200 text-[0.68rem] font-bold uppercase tracking-[0.22em] text-brand-primary">${esc(title)}</p>`;
}

function shell(block: ParsedBlock, body: string): string {
  const head = block.title ? blockHeader(block.title) : '';
  return `<div class="my-8 border border-slate-200 bg-white">${head}${body}</div>`;
}

function sourceLine(source: string): string {
  const text = source.trim();
  return text ? `<span class="block text-xs text-slate-500 mt-1">${esc(text)}</span>` : '';
}

function responsiveCols(count: number): string {
  if (count <= 2) return 'sm:grid-cols-2';
  if (count === 3) return 'sm:grid-cols-3';
  return 'sm:grid-cols-2 lg:grid-cols-4';
}

function renderStatRow(block: ParsedBlock): string {
  const items = block.rows.map((row) => {
    const [value = '', label = '', source = ''] = row;
    return `<div class="bg-white px-5 py-4">
      <p class="text-2xl font-heading font-semibold text-brand-dark leading-tight">${esc(value)}</p>
      <p class="mt-1 text-sm text-slate-700 font-medium">${rich(label)}</p>
      ${sourceLine(source)}
    </div>`;
  }).join('');
  return shell(
    block,
    `<div class="grid ${responsiveCols(block.rows.length)} gap-px bg-slate-200">${items}</div>`,
  );
}

function renderStatHero(block: ParsedBlock): string {
  const [value = '', headline = '', source = ''] = block.rows[0] ?? [];
  const head = block.title ? `<div class="mb-2">${eyebrow(block.title)}</div>` : '';
  return `<div class="my-8 border-l-4 border-brand-primary bg-brand-light px-6 py-5">
    ${head}
    <p class="text-4xl sm:text-5xl font-heading font-semibold text-brand-dark leading-none">${esc(value)}</p>
    <p class="mt-3 text-lg font-heading text-brand-dark">${rich(headline)}</p>
    ${sourceLine(source)}
  </div>`;
}

function renderBarCompare(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [percent = '', label = '', source = ''] = row;
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    return `<div class="px-5 py-3 border-t border-slate-100 first:border-t-0">
      <div class="flex items-baseline justify-between gap-3">
        <span class="text-sm font-medium text-slate-700">${rich(label)}</span>
        <span class="text-sm font-semibold text-brand-dark font-mono">${esc(percent)}%</span>
      </div>
      <div class="mt-2 h-2 bg-slate-100"><div class="h-2 bg-brand-primary" style="width:${value}%"></div></div>
      ${sourceLine(source)}
    </div>`;
  }).join('');
  return shell(block, rows);
}

function renderBeforeAfter(block: ParsedBlock): string {
  const cells = block.rows.map((row) => {
    const [state = '', value = '', note = ''] = row;
    return `<div class="bg-white px-5 py-4">
      <p class="text-[0.68rem] font-bold uppercase tracking-[0.22em] text-brand-primary">${esc(state)}</p>
      <p class="mt-2 text-2xl font-heading font-semibold text-brand-dark leading-tight">${esc(value)}</p>
      <p class="mt-1 text-sm text-slate-600">${rich(note)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="grid sm:grid-cols-2 gap-px bg-slate-200">${cells}</div>`);
}

function renderFeeBreakdown(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [concept = '', amount = '', source = ''] = row;
    return `<div class="flex items-baseline justify-between gap-4 px-5 py-3 border-t border-slate-100 first:border-t-0">
      <div class="min-w-0">
        <p class="text-sm font-medium text-slate-800">${rich(concept)}</p>
        ${sourceLine(source)}
      </div>
      <p class="text-base font-semibold text-brand-dark font-mono whitespace-nowrap">${esc(amount)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div>${rows}</div>`);
}

function renderSteps(block: ParsedBlock): string {
  const items = block.rows.map((row, index) => {
    const [title = '', detail = ''] = row;
    return `<li class="relative pl-10 pb-5 last:pb-0 border-l border-slate-200 ml-3 last:border-transparent">
      <span class="absolute -left-3 top-0 w-6 h-6 bg-brand-primary text-white text-xs font-bold flex items-center justify-center">${index + 1}</span>
      <p class="font-semibold text-brand-dark">${rich(title)}</p>
      <p class="mt-1 text-sm text-slate-600 leading-relaxed">${rich(detail)}</p>
    </li>`;
  }).join('');
  return shell(block, `<ol class="px-5 py-5">${items}</ol>`);
}

function renderTimeline(block: ParsedBlock): string {
  const items = block.rows.map((row) => {
    const [date = '', title = '', detail = ''] = row;
    return `<li class="relative pl-6 pb-5 last:pb-0 border-l border-slate-200 ml-2 last:border-transparent">
      <span class="absolute -left-[5px] top-1.5 w-2.5 h-2.5 bg-brand-primary"></span>
      <p class="text-[0.68rem] font-bold uppercase tracking-[0.22em] text-brand-primary">${esc(date)}</p>
      <p class="mt-1 font-semibold text-brand-dark">${rich(title)}</p>
      <p class="mt-1 text-sm text-slate-600 leading-relaxed">${rich(detail)}</p>
    </li>`;
  }).join('');
  return shell(block, `<ol class="px-5 py-5">${items}</ol>`);
}

function renderFlow(block: ParsedBlock): string {
  const arrow = icon('arrow', 'w-4 h-4 text-brand-primary shrink-0 self-center');
  const nodes = block.rows.map((row, index) => {
    const [title = '', detail = ''] = row;
    return `${index > 0 ? arrow : ''}<div class="flex-1 min-w-[150px] border border-slate-200 bg-brand-light px-4 py-3">
      <p class="font-semibold text-brand-dark text-sm">${rich(title)}</p>
      <p class="mt-1 text-xs text-slate-600 leading-relaxed">${rich(detail)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="flex flex-wrap items-stretch gap-2 px-5 py-4">${nodes}</div>`);
}

function renderChecklist(block: ParsedBlock): string {
  const items = block.rows.map((row) => {
    const [status = '', text = ''] = row;
    const ok = status.trim().toLowerCase() === 'yes';
    const mark = ok
      ? icon('check', 'w-5 h-5 text-brand-primary shrink-0 mt-0.5')
      : icon('x', 'w-5 h-5 text-[#D92D3C] shrink-0 mt-0.5');
    return `<li class="flex items-start gap-3 px-5 py-3 border-t border-slate-100 first:border-t-0">
      ${mark}
      <span class="text-sm text-slate-700 leading-relaxed">${rich(text)}</span>
    </li>`;
  }).join('');
  return shell(block, `<ul>${items}</ul>`);
}

function renderCycle(block: ParsedBlock): string {
  const arrow = icon('arrow', 'w-4 h-4 text-brand-primary shrink-0');
  const loop = icon('refresh', 'w-4 h-4 text-brand-primary shrink-0');
  const nodes = block.rows.map((row, index) => {
    const [title = '', detail = ''] = row;
    return `${index > 0 ? arrow : ''}<div class="flex-1 min-w-[120px] border border-slate-200 bg-white px-3 py-2">
      <p class="text-sm font-semibold text-brand-dark">${rich(title)}</p>
      <p class="mt-0.5 text-xs text-slate-600 leading-relaxed">${rich(detail)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="px-5 py-4"><div class="flex flex-wrap items-center gap-2">${loop}${nodes}${loop}</div></div>`);
}

function renderCalendar(block: ParsedBlock): string {
  const cells = block.rows.map((row) => {
    const [date = '', event = ''] = row;
    return `<div class="bg-white px-4 py-3 border-t-2 border-brand-accent">
      <p class="text-[0.68rem] font-bold uppercase tracking-[0.18em] text-brand-primary">${esc(date)}</p>
      <p class="mt-1 text-sm text-slate-700">${rich(event)}</p>
    </div>`;
  }).join('');
  const cols = block.rows.length <= 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3';
  return shell(block, `<div class="grid ${cols} gap-px bg-slate-200">${cells}</div>`);
}

function renderVersus(block: ParsedBlock): string {
  const cells = block.rows.map((row) => {
    const [option = '', summary = '', detail = ''] = row;
    return `<div class="bg-white px-5 py-4">
      <p class="font-heading text-lg font-semibold text-brand-dark">${esc(option)}</p>
      <p class="mt-1 text-sm font-medium text-brand-primary">${rich(summary)}</p>
      <p class="mt-2 text-sm text-slate-600 leading-relaxed">${rich(detail)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="grid sm:grid-cols-2 gap-px bg-slate-200">${cells}</div>`);
}

function renderProsCons(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [pro = '', con = ''] = row;
    return `<div class="grid sm:grid-cols-2 gap-px bg-slate-200">
      <div class="flex items-start gap-2 bg-white px-5 py-3">
        ${icon('check', 'w-4 h-4 text-brand-primary shrink-0 mt-0.5')}
        <span class="text-sm text-slate-700 leading-relaxed">${rich(pro)}</span>
      </div>
      <div class="flex items-start gap-2 bg-white px-5 py-3">
        ${icon('x', 'w-4 h-4 text-[#D92D3C] shrink-0 mt-0.5')}
        <span class="text-sm text-slate-700 leading-relaxed">${rich(con)}</span>
      </div>
    </div>`;
  }).join('');
  return shell(block, `<div class="divide-y divide-slate-200">${rows}</div>`);
}

function renderMythFact(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [myth = '', fact = ''] = row;
    return `<div class="px-5 py-4 border-t border-slate-100 first:border-t-0 space-y-2">
      <div class="flex items-start gap-2">
        ${icon('x', 'w-4 h-4 text-[#D92D3C] shrink-0 mt-0.5')}
        <p class="text-sm text-slate-500 leading-relaxed">${rich(myth)}</p>
      </div>
      <div class="flex items-start gap-2">
        ${icon('check', 'w-4 h-4 text-brand-primary shrink-0 mt-0.5')}
        <p class="text-sm text-slate-700 leading-relaxed">${rich(fact)}</p>
      </div>
    </div>`;
  }).join('');
  return shell(block, `<div>${rows}</div>`);
}

function renderQuadrant(block: ParsedBlock): string {
  const cells = block.rows.map((row) => {
    const [title = '', detail = ''] = row;
    return `<div class="bg-white px-5 py-4">
      <p class="font-semibold text-brand-dark">${rich(title)}</p>
      <p class="mt-1 text-sm text-slate-600 leading-relaxed">${rich(detail)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="grid grid-cols-1 sm:grid-cols-2 gap-px bg-slate-200">${cells}</div>`);
}

function renderDecisionPath(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [condition = '', outcome = ''] = row;
    return `<li class="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-slate-100 first:border-t-0">
      <span class="text-sm font-medium text-slate-700">${rich(condition)}</span>
      ${icon('arrow', 'w-4 h-4 text-brand-primary shrink-0')}
      <span class="text-sm font-semibold text-brand-dark">${rich(outcome)}</span>
    </li>`;
  }).join('');
  return shell(block, `<ul>${rows}</ul>`);
}

function renderTermGrid(block: ParsedBlock): string {
  const cells = block.rows.map((row) => {
    const [term = '', definition = ''] = row;
    return `<div class="bg-white px-4 py-4">
      <p class="font-semibold text-brand-dark">${rich(term)}</p>
      <p class="mt-1 text-sm text-slate-600 leading-relaxed">${rich(definition)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="grid sm:grid-cols-2 gap-px bg-slate-200">${cells}</div>`);
}

function renderAcronymBreakdown(block: ParsedBlock): string {
  const items = block.rows.map((row) => {
    const [letter = '', meaning = ''] = row;
    return `<li class="flex items-start gap-3 px-5 py-3 border-t border-slate-100 first:border-t-0">
      <span class="w-9 h-9 shrink-0 border border-brand-primary text-brand-primary font-heading font-bold flex items-center justify-center">${esc(letter)}</span>
      <span class="pt-1.5 text-sm text-slate-700 leading-relaxed">${rich(meaning)}</span>
    </li>`;
  }).join('');
  return shell(block, `<ul>${items}</ul>`);
}

function renderKeyTakeaway(block: ParsedBlock): string {
  const items = block.rows.map((row) => {
    const [point = ''] = row;
    return `<li class="flex items-start gap-2">
      ${icon('check', 'w-4 h-4 text-brand-primary shrink-0 mt-0.5')}
      <span class="text-sm text-slate-700 leading-relaxed">${rich(point)}</span>
    </li>`;
  }).join('');
  const head = block.title ? `<div class="mb-2">${eyebrow(block.title)}</div>` : '';
  return `<div class="my-8 border-l-4 border-brand-primary bg-brand-light px-5 py-4">
    ${head}
    <ul class="space-y-2">${items}</ul>
  </div>`;
}

function renderGlossaryList(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [term = '', definition = ''] = row;
    return `<div class="py-3 border-t border-slate-100 first:border-t-0">
      <dt class="text-sm font-semibold text-brand-dark">${rich(term)}</dt>
      <dd class="mt-1 text-sm text-slate-600 leading-relaxed">${rich(definition)}</dd>
    </div>`;
  }).join('');
  return shell(block, `<dl class="px-5">${rows}</dl>`);
}

function renderMockupSearch(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [title = '', url = '', snippet = ''] = row;
    return `<div class="border-l-2 border-slate-200 pl-3">
      <p class="text-base font-medium text-brand-primary">${esc(title)}</p>
      <p class="text-xs text-slate-500 break-all">${esc(url)}</p>
      <p class="mt-1 text-sm text-slate-600 leading-relaxed">${rich(snippet)}</p>
    </div>`;
  }).join('');
  const body = `<div class="px-5 py-4 space-y-4">
    <div class="flex items-center gap-2 border border-slate-200 bg-slate-50 px-3 py-2 text-slate-400">
      ${icon('globe', 'w-4 h-4 shrink-0')}
      <span class="h-2 flex-1 bg-slate-200"></span>
    </div>
    ${rows}
  </div>`;
  return shell(block, body);
}

function renderMockupBrowser(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [field = '', value = ''] = row;
    return `<div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 py-2 last:border-b-0">
      <span class="text-xs uppercase tracking-wider text-slate-500">${esc(field)}</span>
      <span class="text-sm text-slate-800 font-medium text-right">${rich(value)}</span>
    </div>`;
  }).join('');
  const body = `<div class="px-5 py-4">
    <div class="border border-slate-200">
      <div class="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <span class="w-2 h-2 bg-slate-300"></span>
        <span class="w-2 h-2 bg-slate-300"></span>
        <span class="w-2 h-2 bg-slate-300"></span>
        <span class="ml-2 h-2 flex-1 bg-slate-200"></span>
      </div>
      <div class="px-4 py-2">${rows}</div>
    </div>
  </div>`;
  return shell(block, body);
}

function renderMockupPhone(block: ParsedBlock): string {
  const messages = block.rows.map((row) => {
    const [sender = '', message = ''] = row;
    return `<div class="border border-slate-200 bg-white px-3 py-2">
      <p class="text-[0.65rem] font-bold uppercase tracking-wider text-brand-primary">${esc(sender)}</p>
      <p class="mt-1 text-sm text-slate-700 leading-relaxed">${rich(message)}</p>
    </div>`;
  }).join('');
  return shell(
    block,
    `<div class="flex justify-center px-5 py-5">
      <div class="w-full max-w-xs border-2 border-brand-dark bg-slate-50 p-3 space-y-2">${messages}</div>
    </div>`,
  );
}

function renderMockupDocument(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [field = '', value = ''] = row;
    return `<div class="flex items-baseline justify-between gap-3 border-b border-slate-100 py-2 last:border-b-0">
      <span class="text-xs uppercase tracking-wider text-slate-500">${esc(field)}</span>
      <span class="text-sm font-medium text-brand-dark text-right">${rich(value)}</span>
    </div>`;
  }).join('');
  return shell(block, `<div class="px-5 py-5"><div class="border border-slate-200 bg-white p-5">${rows}</div></div>`);
}

function renderMockupCard(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [label = '', value = ''] = row;
    return `<div class="py-1.5 border-b border-white/10 last:border-b-0">
      <p class="text-[0.65rem] font-bold uppercase tracking-[0.18em] text-brand-accent">${esc(label)}</p>
      <p class="mt-0.5 text-sm text-white">${esc(value)}</p>
    </div>`;
  }).join('');
  return shell(block, `<div class="px-5 py-5"><div class="bg-brand-dark px-6 py-5">${rows}</div></div>`);
}

function renderMockupMap(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [zone = '', note = ''] = row;
    return `<div class="flex flex-wrap items-baseline gap-2 border-b border-slate-100 pb-2 last:border-b-0">
      <span class="text-sm font-semibold text-brand-dark">${esc(zone)}</span>
      <span class="text-sm text-slate-600">${rich(note)}</span>
    </div>`;
  }).join('');
  const body = `<div class="px-5 py-4">
    <div class="relative border border-slate-200 bg-brand-light overflow-hidden">
      <svg viewBox="0 0 320 120" class="w-full h-28 text-brand-primary/30" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="160" cy="60" r="14"/>
        <circle cx="160" cy="60" r="30" stroke-dasharray="4 4"/>
        <circle cx="160" cy="60" r="48" stroke-dasharray="4 4"/>
      </svg>
      <span class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-brand-primary">${icon('pin', 'w-6 h-6')}</span>
    </div>
    <div class="mt-3 space-y-2">${rows}</div>
  </div>`;
  return shell(block, body);
}

interface CalloutStyle {
  icon: IconName;
  border: string;
  color: string;
}

const CALLOUT_STYLES: Record<string, CalloutStyle> = {
  info: { icon: 'info', border: 'border-brand-primary', color: 'text-brand-primary' },
  tip: { icon: 'bulb', border: 'border-brand-primary', color: 'text-brand-primary' },
  warning: { icon: 'alert', border: 'border-brand-accent', color: 'text-brand-dark' },
  trap: { icon: 'alert', border: 'border-[#D92D3C]', color: 'text-[#D92D3C]' },
  law: { icon: 'scale', border: 'border-brand-dark', color: 'text-brand-dark' },
};

function renderCallout(block: ParsedBlock): string {
  const first = block.rows[0] ?? [];
  const tone = (first[0] ?? 'info').trim().toLowerCase();
  const style = CALLOUT_STYLES[tone] ?? {
    icon: 'info' as IconName,
    border: 'border-brand-primary',
    color: 'text-brand-primary',
  };
  const paragraphs = block.rows.map((row) => {
    // A malformed row that lost its tone field still renders its text.
    const text = row.length > 1 ? (row[1] ?? '') : (row[0] ?? '');
    return `<p class="text-sm text-slate-700 leading-relaxed">${rich(text)}</p>`;
  }).join('');
  const head = block.title ? `<div class="mb-1">${eyebrow(block.title)}</div>` : '';
  return `<div class="my-8 border-l-4 ${style.border} bg-brand-light px-5 py-4 flex items-start gap-3">
    <span class="shrink-0 mt-0.5 ${style.color}">${icon(style.icon, 'w-5 h-5')}</span>
    <div class="min-w-0 space-y-2">${head}${paragraphs}</div>
  </div>`;
}

function renderPullquote(block: ParsedBlock): string {
  const [quote = '', attribution = ''] = block.rows[0] ?? [];
  const head = block.title ? `<div class="mb-2">${eyebrow(block.title)}</div>` : '';
  const caption = attribution.trim()
    ? `<figcaption class="mt-2 text-sm text-slate-500">${esc(attribution)}</figcaption>`
    : '';
  return `<figure class="my-8 border-l-4 border-brand-accent pl-5 py-1">
    ${head}
    <blockquote class="font-heading text-xl text-brand-dark leading-snug">${rich(quote)}</blockquote>
    ${caption}
  </figure>`;
}

function renderSourceCard(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [label = '', url = ''] = row;
    const href = /^https?:\/\//i.test(url.trim()) ? url.trim() : '';
    const title = href
      ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" class="text-brand-primary hover:underline font-medium">${esc(label)}</a>`
      : `<span class="font-medium text-brand-dark">${esc(label)}</span>`;
    const urlLine = href ? `<p class="text-xs text-slate-500 break-all">${esc(href)}</p>` : '';
    return `<li class="flex items-start gap-2 border-t border-slate-100 py-3 first:border-t-0">
      ${icon('globe', 'w-4 h-4 text-brand-primary shrink-0 mt-0.5')}
      <div class="min-w-0"><p class="text-sm">${title}</p>${urlLine}</div>
    </li>`;
  }).join('');
  return shell(block, `<ul class="px-5 py-2">${rows}</ul>`);
}

function renderDoDont(block: ParsedBlock): string {
  const rows = block.rows.map((row) => {
    const [doText = '', dontText = ''] = row;
    return `<div class="grid sm:grid-cols-2 gap-px bg-slate-200">
      <div class="flex items-start gap-2 bg-white px-5 py-3">
        ${icon('check', 'w-4 h-4 text-brand-primary shrink-0 mt-0.5')}
        <span class="text-sm text-slate-700 leading-relaxed">${rich(doText)}</span>
      </div>
      <div class="flex items-start gap-2 bg-white px-5 py-3">
        ${icon('x', 'w-4 h-4 text-[#D92D3C] shrink-0 mt-0.5')}
        <span class="text-sm text-slate-700 leading-relaxed">${rich(dontText)}</span>
      </div>
    </div>`;
  }).join('');
  return shell(block, `<div class="divide-y divide-slate-200">${rows}</div>`);
}

function renderIconStrip(block: ParsedBlock): string {
  const items = block.rows.map((row) => {
    const [iconName = 'info', label = '', detail = ''] = row;
    return `<div class="flex items-start gap-3 min-w-[160px] flex-1">
      <span class="w-9 h-9 shrink-0 border border-slate-200 bg-brand-light text-brand-primary flex items-center justify-center">${icon(iconName, 'w-4 h-4')}</span>
      <div class="min-w-0">
        <p class="text-sm font-semibold text-brand-dark">${rich(label)}</p>
        <p class="mt-0.5 text-xs text-slate-600 leading-relaxed">${rich(detail)}</p>
      </div>
    </div>`;
  }).join('');
  return shell(block, `<div class="px-5 py-4 flex flex-wrap gap-4">${items}</div>`);
}

const BLOCK_RENDERERS: Record<string, (block: ParsedBlock) => string> = {
  'stat-row': renderStatRow,
  'stat-hero': renderStatHero,
  'bar-compare': renderBarCompare,
  'before-after': renderBeforeAfter,
  'fee-breakdown': renderFeeBreakdown,
  steps: renderSteps,
  timeline: renderTimeline,
  flow: renderFlow,
  checklist: renderChecklist,
  cycle: renderCycle,
  calendar: renderCalendar,
  versus: renderVersus,
  'pros-cons': renderProsCons,
  'myth-fact': renderMythFact,
  quadrant: renderQuadrant,
  'decision-path': renderDecisionPath,
  'term-grid': renderTermGrid,
  'acronym-breakdown': renderAcronymBreakdown,
  'key-takeaway': renderKeyTakeaway,
  'glossary-list': renderGlossaryList,
  'mockup-search': renderMockupSearch,
  'mockup-browser': renderMockupBrowser,
  'mockup-phone': renderMockupPhone,
  'mockup-document': renderMockupDocument,
  'mockup-card': renderMockupCard,
  'mockup-map': renderMockupMap,
  callout: renderCallout,
  pullquote: renderPullquote,
  'source-card': renderSourceCard,
  'do-dont': renderDoDont,
  'icon-strip': renderIconStrip,
};

/**
 * Render one directive block to HTML. Unknown blocks and empty bodies return
 * '' — the quality gate reports them instead of shipping a broken shell.
 */
export function renderBlogBlock(name: string, title: string, rawLines: string[]): string {
  const spec = findBlockSpec(name);
  if (!spec) return '';
  const parsed = parseBlockDirective(name, title, rawLines);
  const block = parsed.block;
  if (!block || block.rows.length === 0) return '';
  const renderer = BLOCK_RENDERERS[name];
  if (!renderer) return '';
  return renderer(block);
}
