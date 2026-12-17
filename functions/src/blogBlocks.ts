/**
 * THE controlled visual-block catalog for blog article bodies.
 *
 * Article markdown never carries its own HTML/SVG/CSS: the model writes a
 * `:::block-name[optional title]` fence with pipe-separated plain-text rows,
 * and the site renderer (`blogBlocksHtml.ts`) owns every pixel, icon and
 * colour. This module is pure data + parsing shared by the prompt, the quality
 * gate and the renderer so all three agree on what exists.
 */

export const BLOCK_FAMILIES = ['data', 'process', 'compare', 'define', 'mockup', 'editorial'] as const;
export type BlockFamily = (typeof BLOCK_FAMILIES)[number];

export const ICON_NAMES = [
  'check', 'x', 'alert', 'info', 'clock', 'calendar', 'dollar', 'receipt',
  'file', 'building', 'users', 'pin', 'arrow', 'bulb', 'scale', 'phone',
  'mail', 'globe', 'shield', 'list', 'star', 'percent', 'flag', 'refresh',
] as const;
export type IconName = (typeof ICON_NAMES)[number];

export const CALLOUT_TONES = ['info', 'tip', 'warning', 'trap', 'law'] as const;

/** Opening fence: `:::block-name` or `:::block-name[Optional title]`. */
export const BLOCK_OPEN = /^\s*:::([a-z][a-z0-9-]*)(?:\[([^\]]*)\])?\s*$/;
/** Closing fence: a bare `:::`. */
export const BLOCK_CLOSE = /^\s*:::\s*$/;

export const MIN_BLOCKS_PER_ARTICLE = 4;
export const MAX_BLOCKS_PER_ARTICLE = 8;
export const MIN_BLOCK_FAMILIES = 3;

export interface BlockSpec {
  name: string;
  family: BlockFamily;
  /** Pipe-separated fields each row must provide, in order. */
  fields: readonly string[];
  minRows: number;
  maxRows: number;
  /** Allowed values for the first field, when limited. */
  enumValues?: readonly string[];
  description: string;
}

export const BLOCK_SPECS: readonly BlockSpec[] = [
  // --- A. Data & numbers ---------------------------------------------------
  {
    name: 'stat-row', family: 'data', fields: ['value', 'label', 'source'], minRows: 2, maxRows: 4,
    description: 'Row of 2-4 headline figures: value is a short number/amount/percent, label says what it measures, source names where the figure comes from.',
  },
  {
    name: 'stat-hero', family: 'data', fields: ['value', 'headline', 'source'], minRows: 1, maxRows: 1,
    description: 'One single dominant figure with a one-line headline and its source.',
  },
  {
    name: 'bar-compare', family: 'data', fields: ['percent', 'label', 'source'], minRows: 2, maxRows: 5,
    description: 'Horizontal bars for 2-5 comparable percentages; first field is a number 0-100.',
  },
  {
    name: 'before-after', family: 'data', fields: ['state', 'value', 'note'], minRows: 2, maxRows: 2,
    description: "Two-column before/after contrast (exactly 2 rows); state names each column, value is the figure, note is one line.",
  },
  {
    name: 'fee-breakdown', family: 'data', fields: ['concept', 'amount', 'source'], minRows: 2, maxRows: 6,
    description: 'Itemized cost list with right-aligned amounts and a source per row.',
  },
  // --- B. Process & time ---------------------------------------------------
  {
    name: 'steps', family: 'process', fields: ['title', 'detail'], minRows: 2, maxRows: 6,
    description: 'Numbered vertical step sequence; title is a bold verb-first lead, detail is one sentence.',
  },
  {
    name: 'timeline', family: 'process', fields: ['date', 'title', 'detail'], minRows: 2, maxRows: 6,
    description: 'Dated milestone timeline: date (or moment), short title, one-sentence detail.',
  },
  {
    name: 'flow', family: 'process', fields: ['title', 'detail'], minRows: 2, maxRows: 5,
    description: 'Node-and-arrow flow of a process; renderer draws the connectors.',
  },
  {
    name: 'checklist', family: 'process', fields: ['status', 'text'], minRows: 2, maxRows: 6,
    enumValues: ['yes', 'no'],
    description: 'Requirements checklist; first field is yes (present/required) or no (not required).',
  },
  {
    name: 'cycle', family: 'process', fields: ['title', 'detail'], minRows: 2, maxRows: 5,
    description: 'Repeating cycle/loop of stages.',
  },
  {
    name: 'calendar', family: 'process', fields: ['date', 'event'], minRows: 2, maxRows: 5,
    description: 'Deadline strip: date or period and what happens then.',
  },
  // --- C. Compare & decide -------------------------------------------------
  {
    name: 'versus', family: 'compare', fields: ['option', 'summary', 'detail'], minRows: 2, maxRows: 2,
    description: 'Two options compared side by side (exactly 2 rows).',
  },
  {
    name: 'pros-cons', family: 'compare', fields: ['pro', 'con'], minRows: 2, maxRows: 5,
    description: 'Paired advantages and risks, one pair per row.',
  },
  {
    name: 'myth-fact', family: 'compare', fields: ['myth', 'fact'], minRows: 2, maxRows: 5,
    description: 'Myth vs corrected fact rows.',
  },
  {
    name: 'quadrant', family: 'compare', fields: ['title', 'detail'], minRows: 4, maxRows: 4,
    description: '2x2 matrix: exactly 4 rows in order top-left, top-right, bottom-left, bottom-right.',
  },
  {
    name: 'decision-path', family: 'compare', fields: ['condition', 'outcome'], minRows: 2, maxRows: 4,
    description: 'When/if condition -> what to do.',
  },
  // --- D. Definitions ------------------------------------------------------
  {
    name: 'term-grid', family: 'define', fields: ['term', 'definition'], minRows: 2, maxRows: 4,
    description: '2-4 term tiles with one-line definitions.',
  },
  {
    name: 'acronym-breakdown', family: 'define', fields: ['letter', 'meaning'], minRows: 2, maxRows: 6,
    description: 'Acronym broken down letter by letter (or chunk by chunk).',
  },
  {
    name: 'key-takeaway', family: 'define', fields: ['point'], minRows: 1, maxRows: 3,
    description: 'Boxed summary of 1-3 key points; each row is one plain sentence.',
  },
  {
    name: 'glossary-list', family: 'define', fields: ['term', 'definition'], minRows: 2, maxRows: 6,
    description: 'Hairline-divided glossary rows.',
  },
  // --- E. Mockups ----------------------------------------------------------
  {
    name: 'mockup-search', family: 'mockup', fields: ['title', 'url', 'snippet'], minRows: 1, maxRows: 3,
    description: 'Stylised search-result preview (always illustrative, never a real screenshot).',
  },
  {
    name: 'mockup-browser', family: 'mockup', fields: ['field', 'value'], minRows: 1, maxRows: 4,
    description: 'Browser-frame mockup of a form or portal.',
  },
  {
    name: 'mockup-phone', family: 'mockup', fields: ['sender', 'message'], minRows: 1, maxRows: 4,
    description: 'Phone-frame mockup of an SMS or app message.',
  },
  {
    name: 'mockup-document', family: 'mockup', fields: ['field', 'value'], minRows: 1, maxRows: 4,
    description: 'Official-looking document mockup (form fields and values).',
  },
  {
    name: 'mockup-card', family: 'mockup', fields: ['label', 'value'], minRows: 1, maxRows: 4,
    description: 'Business/NAP card mockup (name, address, phone, hours...).',
  },
  {
    name: 'mockup-map', family: 'mockup', fields: ['zone', 'note'], minRows: 1, maxRows: 4,
    description: 'Service-area map diagram with coverage zones and notes.',
  },
  // --- F. Editorial emphasis ----------------------------------------------
  {
    name: 'callout', family: 'editorial', fields: ['tone', 'text'], minRows: 1, maxRows: 2,
    enumValues: CALLOUT_TONES,
    description: 'Highlighted box: tone is info|tip|warning|trap|law, text is 1-2 sentences.',
  },
  {
    name: 'pullquote', family: 'editorial', fields: ['quote', 'attribution'], minRows: 1, maxRows: 1,
    description: 'Large pull quote with attribution (use an empty attribution only if none is honest).',
  },
  {
    name: 'source-card', family: 'editorial', fields: ['label', 'url'], minRows: 1, maxRows: 5,
    description: 'List of official sources; url must be a full http(s) link.',
  },
  {
    name: 'do-dont', family: 'editorial', fields: ['do', 'dont'], minRows: 2, maxRows: 5,
    description: 'Side-by-side correct practice vs common mistake, one pair per row.',
  },
  {
    name: 'icon-strip', family: 'editorial', fields: ['icon', 'label', 'detail'], minRows: 2, maxRows: 4,
    enumValues: ICON_NAMES,
    description: 'Row of icons + short label + one-line detail; icon must be an allowed icon name.',
  },
];

const SPECS_BY_NAME = new Map<string, BlockSpec>(BLOCK_SPECS.map((spec) => [spec.name, spec]));

export function findBlockSpec(name: string): BlockSpec | undefined {
  return SPECS_BY_NAME.get(name);
}

export function isIconName(name: string): name is IconName {
  return (ICON_NAMES as readonly string[]).includes(name);
}

export interface ParsedBlock {
  name: string;
  title: string;
  rows: string[][];
  spec: BlockSpec;
}

export interface BlockParseResult {
  block?: ParsedBlock;
  issues: string[];
}

/**
 * Parse and validate one directive block. Never throws: the renderer tolerates
 * bad rows (padding missing fields) while the quality gate reports the issues.
 */
export function parseBlockDirective(name: string, title: string, rawLines: string[]): BlockParseResult {
  const spec = findBlockSpec(name);
  if (!spec) {
    return { issues: [`unknown visual block ":::${name}"`] };
  }

  const issues: string[] = [];
  const lines = rawLines.map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length < spec.minRows || lines.length > spec.maxRows) {
    issues.push(`expected ${spec.minRows}-${spec.maxRows} rows, found ${lines.length}`);
  }

  const rows: string[][] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    let fields: string[];
    if (spec.fields.length === 1) {
      fields = [line];
    } else {
      const parts = line.split('|').map((part) => part.trim());
      if (parts.length !== spec.fields.length) {
        issues.push(
          `row ${i + 1}: expected ${spec.fields.length} pipe-separated fields (${spec.fields.join(' | ')}), found ${parts.length}`,
        );
      }
      if (parts.length > spec.fields.length) {
        const head = parts.slice(0, spec.fields.length - 1);
        const tail = parts.slice(spec.fields.length - 1).join(' | ');
        fields = [...head, tail];
      } else {
        fields = [...parts];
      }
      while (fields.length < spec.fields.length) fields.push('');
    }
    rows.push(fields);
  }

  if (spec.enumValues) {
    const allowed = spec.enumValues;
    rows.forEach((row, index) => {
      const first = (row[0] ?? '').toLowerCase();
      if (!(allowed as readonly string[]).includes(first)) {
        issues.push(`row ${index + 1}: "${row[0] ?? ''}" must be one of ${allowed.join(', ')}`);
      }
    });
  }

  if (name === 'bar-compare') {
    rows.forEach((row, index) => {
      const raw = (row[0] ?? '').trim();
      const percent = Number(raw);
      if (!/^\d{1,3}$/.test(raw) || !Number.isFinite(percent) || percent < 0 || percent > 100) {
        issues.push(`row ${index + 1}: percent must be a number between 0 and 100`);
      }
    });
  }

  if (name === 'source-card') {
    rows.forEach((row, index) => {
      if (!/^https?:\/\/\S+$/i.test((row[1] ?? '').trim())) {
        issues.push(`row ${index + 1}: url must be a full http(s) link`);
      }
    });
  }

  return { block: { name, title: title.trim(), rows, spec }, issues };
}

/** Unique block names found in one markdown body, skipping fenced code. */
export function extractBlockNames(markdown: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  let inFence = false;
  for (const raw of String(markdown ?? '').split('\n')) {
    const line = raw;
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(BLOCK_OPEN);
    const name = match?.[1];
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}
