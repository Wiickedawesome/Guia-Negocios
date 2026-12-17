/**
 * Tests for the single blog prompt contract and its shared internal-link
 * allowlist. These cover the rules that drifted apart when four generators
 * each owned their own copy.
 *
 * Run: npm test (node --test, no extra dependency)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInternalLinkAllowlist,
  repairInternalLinks,
  STATIC_SITE_PATHS,
} from '../internalLinks.js';
import { buildBlogGenerationPrompt } from '../blogContract.js';

test('allowlist always includes static paths and published posts', () => {
  const allowlist = buildInternalLinkAllowlist([
    { slugEs: 'guia', slugEn: 'guide', titleEs: 'Guía', titleEn: 'Guide' },
  ]);
  const urls = allowlist.map((option) => option.url);
  for (const path of STATIC_SITE_PATHS) assert.ok(urls.includes(path), `missing ${path}`);
  assert.ok(urls.includes('/es/blog/guia/'));
  assert.ok(urls.includes('/en/blog/guide/'));
});

test('REGRESSION: an invented internal link is unwrapped, keeping its label', () => {
  const allowlist = buildInternalLinkAllowlist([]);
  const result = repairInternalLinks('Ver [guía inventada](/es/blog/no-existe/) aquí.', allowlist);
  assert.equal(result.markdown, 'Ver guía inventada aquí.');
  assert.deepEqual(result.unwrapped, ['/es/blog/no-existe/']);
});

test('a missing trailing slash is canonicalised to the allowlisted path', () => {
  const allowlist = buildInternalLinkAllowlist([]);
  const result = repairInternalLinks('[Contacto](/es/contact)', allowlist);
  assert.equal(result.markdown, '[Contacto](/es/contact/)');
});

test('the generation prompt carries every shared rule from one contract', () => {
  const prompt = buildBlogGenerationPrompt({
    sourcesRule: 'with verified links.',
    researchSection: '',
    internalLinkPrompt: 'INTERNAL LINKING — ALLOWLIST ONLY',
  });
  assert.ok(prompt.includes('MARKDOWN ONLY'));
  assert.ok(prompt.includes('IMG_SLOT_1') && prompt.includes('IMG_SLOT_2'));
  assert.ok(prompt.includes('TITLE BUDGET'));
  assert.ok(prompt.includes('EXACTLY TWO body image placeholders'));
});
