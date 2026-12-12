/**
 * Dump every raw HTML block and ASCII fence in published blog content.
 *
 * Writes `/tmp/blocks.json` plus a readable `/tmp/blocks.txt`. Each block gets
 * a stable id (`slug::field::NN`) that hand-written replacements key off.
 *
 *   node scripts/dump-blocks.mjs
 */

import { writeFileSync } from 'node:fs';
import {
  FIELDS,
  accessToken,
  blockId,
  loadBlogs,
  precedingHeading,
  splitBody,
} from './blog-blocks.mjs';

const token = accessToken();
const blogs = (await loadBlogs(token)).filter((blog) => blog.status === 'Published');

const blocks = [];

for (const blog of blogs) {
  for (const field of FIELDS) {
    const body = blog[field] ?? '';
    if (!body.trim()) continue;

    const segments = splitBody(body);
    let ordinal = 0;

    segments.forEach((segment, segmentIndex) => {
      if (segment.kind !== 'html') return;
      ordinal += 1;
      blocks.push({
        id: blockId(blog.slugEs, field, ordinal),
        slug: blog.slugEs,
        field,
        ordinal,
        fence: Boolean(segment.fence),
        heading: precedingHeading(segments, segmentIndex),
        lineCount: segment.text.split('\n').length,
        text: segment.text,
      });
    });
  }
}

writeFileSync('/tmp/blocks.json', JSON.stringify(blocks, null, 2));

const readable = blocks
  .map(
    (block) =>
      `\n@BLOCK ${block.id}\n@HEADING ${block.heading}\n@LINES ${block.lineCount}${
        block.fence ? '\n@FENCE' : ''
      }\n${block.text}\n@END`,
  )
  .join('\n');

writeFileSync('/tmp/blocks.txt', readable);

console.log(`${blocks.length} block(s) — ${blocks.filter((b) => b.fence).length} fence(s)`);
console.log('JSON: /tmp/blocks.json');
console.log('Text: /tmp/blocks.txt');
