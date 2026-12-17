/**
 * Single source of truth for the blog listing categories.
 *
 * Stored on `blogs.category` — one key per post, shared by both languages.
 * Human-readable labels live in `src/i18n/{es,en}.json` under `blog.categories`.
 * Kept under functions/ so the draft machine and the site build (which imports
 * from functions/src already, see blogBlocks) read the same list.
 */
export const BLOG_CATEGORIES = [
  'llc',
  'impuestos',
  'licencias',
  'contabilidad',
  'banca-credito',
  'marketing',
  'primeros-pasos',
] as const;

export type BlogCategory = (typeof BLOG_CATEGORIES)[number];

/** Returns the category key, or '' when the stored value is missing/unknown. */
export function normalizeCategory(value: unknown): BlogCategory | '' {
  if (typeof value !== 'string') return '';
  const key = value.trim().toLowerCase();
  return (BLOG_CATEGORIES as readonly string[]).includes(key) ? (key as BlogCategory) : '';
}
