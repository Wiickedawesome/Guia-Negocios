const EXCERPT_MAX_CHARS = 155;

/**
 * Plain-text excerpt derived from a Markdown body.
 *
 * Blog listings read `metaDescEs` / `metaDescEn`, while `metaDesc` itself is
 * authored in English. Without a Spanish description the /es/ pages served
 * English copy in their meta description and card text (verified live
 * 2026-12-09), so derive one from the Spanish body instead of mixing languages.
 */
export function deriveExcerpt(markdown: string | undefined): string {
  if (!markdown) return '';
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= EXCERPT_MAX_CHARS) return text;
  const clipped = text.slice(0, EXCERPT_MAX_CHARS);
  const boundary = clipped.lastIndexOf(' ');
  return `${(boundary > 60 ? clipped.slice(0, boundary) : clipped).trimEnd()}…`;
}
