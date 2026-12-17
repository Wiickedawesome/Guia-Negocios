import {
  BLOCK_CLOSE,
  BLOCK_OPEN,
  MAX_BLOCKS_PER_ARTICLE,
  MIN_BLOCK_FAMILIES,
  MIN_BLOCKS_PER_ARTICLE,
  findBlockSpec,
  parseBlockDirective,
} from './blogBlocks.js';

/**
 * Article quality gate.
 *
 * This is the always-on half of the eval harness: every generated draft is
 * measured before it is saved, and the measurements are stored on the draft so
 * a reviewer sees what failed without re-reading the whole article.
 *
 * It exists because the previous generation path checked nothing. Measured
 * 2026-12-11 across the 12 published posts: average 1,412 ES / 1,496 EN words
 * and 8 of 12 Spanish bodies under 2,000 words — against a prompt that asked
 * for 2,000-3,500. Nothing measured that gap, so nothing reported it.
 */

/**
 * Word target for ONE language version. Both languages are generated, so a
 * finished bilingual post is 4,000-7,000 words. 2,500 is the intended average.
 */
export const WORD_MIN = 2000;
export const WORD_MAX = 3500;

/**
 * Stored title budget. BaseLayout appends " | GUIA NEGOCIOS" (16 chars) to
 * the rendered `<title>`, and the SEO crawler flags rendered titles outside
 * 25-70 chars — so a stored title must be 9-54 chars (40-52 is the SERP sweet
 * spot). See docs/04-firebase-and-cms.md "Title-length budget".
 */
export const TITLE_MIN_LENGTH = 9; // 25 rendered - 16 suffix
export const TITLE_MAX_LENGTH = 54; // 70 rendered - 16 suffix
export const TITLE_TARGET = '40-54';

/** Violations for titles outside the stored budget; empty means both are valid. */
export function titleLengthIssues(titleEs: string, titleEn: string): string[] {
  const issues: string[] = [];
  const entries: Array<[string, string]> = [['Spanish', titleEs], ['English', titleEn]];
  for (const [language, title] of entries) {
    const length = (title || '').trim().length;
    if (length === 0) issues.push(`${language} title is empty`);
    else if (length < TITLE_MIN_LENGTH) issues.push(`${language} title is ${length} chars (min ${TITLE_MIN_LENGTH})`);
    else if (length > TITLE_MAX_LENGTH) issues.push(`${language} title is ${length} chars (max ${TITLE_MAX_LENGTH})`);
  }
  return issues;
}

/** Brand palette. Anything else with real chroma in CSS/HTML is a violation. */
export const ALLOWED_HEX = ['#1B4E2B', '#F0C850', '#1A2E35', '#F2F7F4', '#1E2A2F', '#D92D3C'];

/**
 * The prompt allows "Tailwind neutral utilities (slate-*, white, black/10)", so
 * greys, whites and blacks are legitimate. Only chroma is a violation — a hex
 * whose channels differ is a colour someone had to pick, and the palette lock
 * exists to stop exactly that. Flagging #FFFFFF made the gate cry wolf on real
 * infographics, which is worse than not checking at all.
 */
function isNeutralHex(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // 40/255 ≈ 16% chroma. Measured separation on our own content: neutral
  // slate/grey values reach 37 (#718096, the old Tailwind gray-500) while the
  // forbidden accents are an order of magnitude away — #2563EB = 198,
  // #7C3AED = 176. So this catches every real colour without flagging a border.
  return max - min <= 40;
}

/** Internal paths an article may link to without an allowlist entry. */
const ALWAYS_ALLOWED_PATHS = ['/es/contact/', '/en/contact/'];

/** Phrasings that make a dollar amount OUR price rather than a third party's. */
const OUR_PRICE_MARKERS =
  /\b(nuestro paquete|nuestros paquetes|nuestro servicio|nuestros servicios|nuestro precio|nuestros precios|nuestra tarifa|nuestras tarifas|our package|our packages|our service|our services|our fee|our fees|our price|our prices)\b/;

/** Phrasings that make a nearby dollar amount someone else's published fee. */
const THIRD_PARTY_FEE_MARKERS =
  /\b(banco|bank|bancos|irs|sos\.tn\.gov|sba|tn\.gov|estado|state|condado|county|saldo m[ií]nimo|minimum balance|tarifa mensual|monthly fee|annual fee|cuota anual)\b/;

/**
 * Position of the LAST match of `pattern` in `text`, or -1. Used to decide
 * which of two competing cues is nearest the dollar amount.
 */
function lastMatchIndex(text: string, pattern: RegExp): number {
  let last = -1;
  for (const match of text.matchAll(new RegExp(pattern.source, 'gi'))) {
    last = match.index ?? last;
  }
  return last;
}

export interface ArticleAudit {
  words: number;
  meetsLength: boolean;
  violations: string[];
}

/**
 * Words that mark an H2 as the official-sources block, in either language.
 *
 * This is THE definition — the repair and repair-verification scripts import it
 * from the compiled module rather than keeping their own copies, because three
 * different narrow regexes is exactly how three posts ended up with two sources
 * sections each ("Official Resources" was invisible to a matcher that only knew
 * the word "sources").
 *
 * "Trade Reference Verification" must NOT match, so a bare "reference" is not
 * enough: English needs the qualifier, Spanish uses unambiguous nouns.
 */
export function isSourcesHeading(line: string): boolean {
  if (!/^##\s+/.test(line)) return false;
  const text = line.replace(/^##\s+/, '').toLowerCase();
  if (/\b(fuentes|referencias)\b/.test(text)) return true;
  if (/(official|authoritative)\s+(sources?|references?|resources?)/.test(text)) return true;
  if (/recursos?\s+oficiales/.test(text)) return true;
  return /^(sources?|references?|resources?)\b/.test(text);
}

const H2_HEADING = /^##\s+/;
const H1_HEADING = /^#\s+\S/;
const FENCE = /^\s*```/;

/** Box-drawing and arrow glyphs. Outside a fence these render as junk paragraphs. */
const ASCII_ART = /[├└│┌┐┘┬┴┼─►←↑↓]/;

/**
 * A raw HTML block at the start of a line. Blog bodies are markdown: the site's
 * design system owns all styling, so a generated card, grid or inline SVG is a
 * defect, not a flourish. This is the check that would have caught the 119
 * Tailwind blocks (rounded-2xl cards, pill badges, shadow-sm, text-xs, inline
 * <svg>) that had to be rewritten by hand out of all 12 published posts.
 */
const HTML_BLOCK = /^\s*<(?:div|table|section|figure|aside|svg|span|p)\b/i;

/** Count words in markdown, ignoring HTML tags, code fences and table pipes. */
export function countWords(markdown: string): number {
  const text = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^:::[^\n]*$/gm, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_>`|~-]/g, ' ');
  return text.split(/\s+/).filter(Boolean).length;
}

export interface ArticleAuditOptions {
  /** Internal paths the prompt promised. Anything else would 404 on the site. */
  allowedInternalPaths?: Iterable<string>;
  /**
   * Check for the two IMG_SLOT_N tokens. Only meaningful on a RAW draft — once
   * the slots are filled with real URLs the count is legitimately zero, so
   * auditing published content with this on would flag every finished article.
   */
  expectImageSlots?: boolean;
  /**
   * Enforce the controlled visual-block variety rules (minimum 4 blocks, at
   * least 3 families). Only meaningful on a fresh draft, like expectImageSlots.
   */
  expectBlocks?: boolean;
}

/**
 * Measure one language version and list what is wrong with it.
 */
export function auditArticle(
  markdown: string,
  options: ArticleAuditOptions = {},
): ArticleAudit {
  const body = String(markdown || '');
  const words = countWords(body);
  const violations: string[] = [];

  if (words < WORD_MIN) {
    violations.push(`length: ${words} words, under the ${WORD_MIN} minimum`);
  }
  if (words > WORD_MAX * 1.4) {
    violations.push(`length: ${words} words, far over the ${WORD_MAX} target`);
  }

  const allowed = new Set([...ALWAYS_ALLOWED_PATHS, ...(options.allowedInternalPaths ?? [])]);
  const internalLinks = [...body.matchAll(/\]\((\/[^)\s]*)\)/g)].map((match) => match[1] ?? '');
  for (const path of new Set(internalLinks)) {
    const normalised = path === '/' ? path : `${path.replace(/\/$/, '')}/`;
    if (!allowed.has(normalised)) {
      violations.push(`internal link not in allowlist: ${path}`);
    }
  }

  const hexes = new Set([...body.matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((match) => match[0].toUpperCase()));
  for (const hex of hexes) {
    if (!ALLOWED_HEX.includes(hex) && !isNeutralHex(hex)) {
      violations.push(`off-palette colour: ${hex}`);
    }
  }

  // Service prices must never be published. Tennessee's own $300 filing fee,
  // IRS credit amounts and a third-party bank's monthly fee are all legitimate;
  // a price attached to OUR service name is not.
  //
  // This used to key on bare "desde"/"nuestro", which flagged 9 real bank fees
  // in an article comparing business accounts ("Cuentas comerciales desde $0 de
  // saldo mínimo"). It now needs a marker that names our service, and that
  // marker must be CLOSER to the amount than any third-party one — a fixed
  // window is not enough, because an unrelated earlier sentence mentioning the
  // "Secretaría de Estado" would otherwise suppress a genuine violation.
  for (const match of body.matchAll(/\$\s?\d[\d,]*(?:\.\d{2})?(?:\s?\/\s?(?:mes|month|mo))?/gi)) {
    const window = body.slice(Math.max(0, match.index - 120), match.index).toLowerCase();
    const ours = lastMatchIndex(window, OUR_PRICE_MARKERS);
    const theirs = lastMatchIndex(window, THIRD_PARTY_FEE_MARKERS);
    if (ours >= 0 && ours > theirs) {
      violations.push(`possible published price: ${match[0].trim()}`);
    }
  }

  if (options.expectImageSlots) {
    const imageSlots = (body.match(/\]\(IMG_SLOT_\d+\)/g) || []).length;
    if (imageSlots !== 2) {
      violations.push(`image slots: expected exactly 2, found ${imageSlots}`);
    }
  }

  // --- Structural checks -------------------------------------------------
  // These exist because a repair run appended sections to live articles and
  // shipped two visible defects: sources stranded mid-article (sometimes
  // duplicated), and ASCII diagrams that the renderer had no fence support for
  // so they spilled out as paragraphs and table cells. A word count says
  // nothing about any of that, so it has to be checked explicitly.
  const lines = body.split('\n');
  const h2Indexes: number[] = [];
  const sourcesIndexes: number[] = [];
  let fenceCount = 0;
  let insideFence = false;
  const strayArt: number[] = [];
  const fencedArt: number[] = [];
  const bodyH1: number[] = [];
  const htmlBlocks: number[] = [];
  const callouts: number[] = [];
  const hrLines: number[] = [];
  let inCallout = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (FENCE.test(line)) {
      fenceCount += 1;
      insideFence = !insideFence;
      continue;
    }
    if (insideFence) {
      if (ASCII_ART.test(line)) fencedArt.push(i + 1);
      continue;
    }
    if (/^\s*>/.test(line)) {
      if (!inCallout) callouts.push(i + 1);
      inCallout = true;
    } else {
      inCallout = false;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) hrLines.push(i + 1);
    if (H1_HEADING.test(line)) bodyH1.push(i + 1);
    if (HTML_BLOCK.test(line)) htmlBlocks.push(i + 1);
    if (H2_HEADING.test(line)) {
      h2Indexes.push(i);
      if (isSourcesHeading(line)) sourcesIndexes.push(i);
    }
    if (ASCII_ART.test(line)) strayArt.push(i + 1);
  }

  if (fenceCount % 2 === 1) {
    violations.push(`unbalanced code fences: ${fenceCount} fence markers, one block never closed`);
  }

  if (sourcesIndexes.length === 0) {
    violations.push('missing the official-sources section');
  } else if (sourcesIndexes.length > 1) {
    violations.push(`${sourcesIndexes.length} official-sources sections; there must be exactly one`);
  } else if (sourcesIndexes[0] !== h2Indexes[h2Indexes.length - 1]) {
    const after = h2Indexes.filter((index) => index > (sourcesIndexes[0] ?? 0)).length;
    violations.push(`official-sources section is not the last H2 (${after} section(s) follow it)`);
  }

  if (strayArt.length) {
    violations.push(`${strayArt.length} ASCII-diagram line(s) outside a code fence (from line ${strayArt[0]})`);
  }

  // A fenced diagram renders as monospace typewriter art, which is not
  // editorial content. Every diagram belongs in prose or a markdown table.
  if (fencedArt.length) {
    violations.push(`${fencedArt.length} ASCII-diagram line(s) inside a code fence (from line ${fencedArt[0]})`);
  }

  // The article hero renders the page's only <h1>. A markdown H1 in the body
  // prints the title a second time under the hero.
  if (bodyH1.length) {
    violations.push(`body repeats the title as an H1 heading (line ${bodyH1[0]})`);
  }

  // Blog bodies are markdown. A raw HTML block bypasses the design system and
  // cannot be styled or restyled with the rest of the site.
  if (htmlBlocks.length) {
    violations.push(`${htmlBlocks.length} raw HTML block(s) in the body, starting line ${htmlBlocks[0]}`);
  }

  // The editorial system allows at most one callout and a single horizontal
  // rule after the opening hook (docs/03 §1.8, blog-visual-designer §2). Both a
  // blockquote callout and a `:::callout` block count toward that limit.
  if (callouts.length > 1) {
    violations.push(`${callouts.length} blockquote callouts (lines ${callouts.join(', ')}); at most one per article`);
  }
  if (hrLines.length > 1) {
    violations.push(`${hrLines.length} horizontal rules (lines ${hrLines.join(', ')}); use a single --- after the opening hook at most`);
  }

  // --- Controlled visual blocks (:::name[Title] ... :::) ------------------
  const blockNames: string[] = [];
  let openBlock: { name: string; title: string; line: number; body: string[] } | null = null;
  let blockInCodeFence = false;
  let lastBlockCloseLine = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (FENCE.test(line)) {
      blockInCodeFence = !blockInCodeFence;
      continue;
    }
    if (blockInCodeFence) continue;
    if (openBlock) {
      if (BLOCK_CLOSE.test(line)) {
        const parsed = parseBlockDirective(openBlock.name, openBlock.title, openBlock.body);
        for (const issue of parsed.issues) {
          violations.push(`visual block :::${openBlock.name} (line ${openBlock.line}): ${issue}`);
        }
        blockNames.push(openBlock.name);
        openBlock = null;
        lastBlockCloseLine = i;
      } else {
        openBlock.body.push(line);
      }
      continue;
    }
    const openMatch = line.match(BLOCK_OPEN);
    if (openMatch) {
      if (lastBlockCloseLine >= 0) {
        const between = lines.slice(lastBlockCloseLine + 1, i);
        const hasProse = between.some((betweenLine) => {
          const trimmed = betweenLine.trim();
          if (!trimmed) return false;
          if (BLOCK_OPEN.test(trimmed) || BLOCK_CLOSE.test(trimmed)) return false;
          if (/^#{1,6}\s/.test(trimmed)) return false;
          if (trimmed.startsWith('|')) return false;
          if (/^!\[/.test(trimmed)) return false;
          return true;
        });
        if (!hasProse) {
          violations.push(`visual blocks placed back-to-back near line ${i + 1}; separate every pair of blocks with a prose paragraph`);
        }
      }
      openBlock = {
        name: openMatch[1] ?? '',
        title: openMatch[2] ?? '',
        line: i + 1,
        body: [],
      };
    }
  }
  if (openBlock) {
    violations.push(`unclosed visual block :::${openBlock.name} opened at line ${openBlock.line}`);
  }

  if (blockNames.length > 0 || options.expectBlocks) {
    if (options.expectBlocks && blockNames.length < MIN_BLOCKS_PER_ARTICLE) {
      violations.push(`visual blocks: found ${blockNames.length}, expected at least ${MIN_BLOCKS_PER_ARTICLE}`);
    }
    if (blockNames.length > MAX_BLOCKS_PER_ARTICLE) {
      violations.push(`visual blocks: ${blockNames.length} used, maximum is ${MAX_BLOCKS_PER_ARTICLE}`);
    }
    const blockCounts = new Map<string, number>();
    for (const name of blockNames) blockCounts.set(name, (blockCounts.get(name) ?? 0) + 1);
    for (const [name, count] of blockCounts) {
      if (count > 1) {
        violations.push(`visual block :::${name} used ${count} times; max 1 of each type per article`);
      }
    }
    const families = new Set<string>();
    for (const name of blockCounts.keys()) {
      const spec = findBlockSpec(name);
      if (spec) families.add(spec.family);
    }
    if (options.expectBlocks && families.size < MIN_BLOCK_FAMILIES) {
      violations.push(`visual blocks: ${families.size} family(ies); use at least ${MIN_BLOCK_FAMILIES} families`);
    }
  }

  const blockCallouts = blockNames.filter((name) => name === 'callout').length;
  if (callouts.length + blockCallouts > 1) {
    violations.push(`callouts: ${callouts.length} blockquote + ${blockCallouts} :::callout block; use at most one callout per article`);
  }

  return { words, meetsLength: words >= WORD_MIN, violations };
}
