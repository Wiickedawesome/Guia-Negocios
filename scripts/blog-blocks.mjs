/**
 * Shared block extraction for blog content normalisation.
 *
 * Both the dump step and the apply step use these exact functions, so the
 * block boundaries the replacements were authored against are the same
 * boundaries that get replaced. Any mismatch is a hard failure, never a
 * silent partial edit.
 */

import { execFileSync } from 'node:child_process';

const PROJECT = 'guianegocios-prod';

export const FIELDS = ['contentEs', 'contentEn'];

export function accessToken() {
  return execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
}

function decode(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decode);
  if ('mapValue' in value) {
    return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([k, v]) => [k, decode(v)]));
  }
  return undefined;
}

export async function loadBlogs(token) {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/blogs?pageSize=300`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Firestore ${res.status}: ${await res.text()}`);
  const body = await res.json();
  return (body.documents ?? []).map((doc) => {
    const out = { id: doc.name.split('/').pop() };
    for (const [key, value] of Object.entries(doc.fields ?? {})) out[key] = decode(value);
    return out;
  });
}

const OPEN_TAG = /<(?:div|table|section|figure|aside|ul|ol|li|p|h[1-6]|span|strong|em|blockquote|pre|svg)\b/gi;
const CLOSE_TAG = /<\/(?:div|table|section|figure|aside|ul|ol|li|p|h[1-6]|span|strong|em|blockquote|pre|svg)>/gi;
const BLOCK_START = /^\s*<(?:div|table|section|figure|aside|svg)\b/i;

export const HTML_BLOCK_START = BLOCK_START;

/**
 * Split a body into an ordered list of segments.
 *
 *   { kind: 'text',  text }
 *   { kind: 'html',  text, start, end }
 *   { kind: 'fence', text, start, end }
 *
 * Line numbers are 0-based and inclusive of `start`, exclusive of `end`.
 */
export function splitBody(body) {
  const lines = body.split('\n');
  const segments = [];
  let buffer = [];

  const flushText = () => {
    if (!buffer.length) return;
    segments.push({ kind: 'text', text: buffer.join('\n') });
    buffer = [];
  };

  let index = 0;
  while (index < lines.length) {
    if (BLOCK_START.test(lines[index])) {
      const start = index;
      let depth = 0;
      for (; index < lines.length; index += 1) {
        depth += (lines[index].match(OPEN_TAG) ?? []).length;
        depth -= (lines[index].match(CLOSE_TAG) ?? []).length;
        if (depth <= 0) {
          index += 1;
          break;
        }
      }
      flushText();
      segments.push({ kind: 'html', text: lines.slice(start, index).join('\n'), start, end: index });
      continue;
    }

    if (/^\s*```/.test(lines[index])) {
      const start = index;
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) index += 1;
      index += 1;
      flushText();
      segments.push({ kind: 'html', fence: true, text: lines.slice(start, index).join('\n'), start, end: index });
      continue;
    }

    buffer.push(lines[index]);
    index += 1;
  }

  flushText();
  return segments;
}

/** Stable identifier for one block inside one document field. */
export function blockId(slug, field, ordinal) {
  return `${slug}::${field}::${String(ordinal).padStart(2, '0')}`;
}

/** Heading that precedes a block, used only for human review. */
export function precedingHeading(segments, segmentIndex) {
  for (let i = segmentIndex - 1; i >= 0; i -= 1) {
    const segment = segments[i];
    if (segment.kind !== 'text') continue;
    const headings = [...segment.text.matchAll(/^#{1,6}\s+(.+)$/gm)];
    if (headings.length) return headings[headings.length - 1][1].trim();
  }
  return '';
}

export { PROJECT };
