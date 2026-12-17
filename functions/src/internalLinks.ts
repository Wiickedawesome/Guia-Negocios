/**
 * Internal-link allowlist + repair for AI-generated articles.
 *
 * The draft generators used to let the model author any URL it liked, which
 * produced links such as `/es/contabilidad-para-restaurantes` — plausible,
 * well-translated, and 404. Nothing downstream validated them.
 *
 * This module is the SINGLE definition used by every blog surface: the server
 * blog machine imports it directly, and `src/utils/internal-links.ts`
 * re-exports it so the admin pages share the same allowlist and repair pass.
 */

/** Paths that always exist, independent of the Firestore `blogs` collection. */
export const STATIC_SITE_PATHS = [
  '/',
  '/es/services/',
  '/es/about/',
  '/es/blog/',
  '/es/contact/',
  '/es/faq/',
  '/en/services/',
  '/en/about/',
  '/en/blog/',
  '/en/contact/',
  '/en/faq/',
] as const;

export interface LinkablePost {
  slugEs?: string;
  slugEn?: string;
  titleEs?: string;
  titleEn?: string;
}

export interface InternalLinkOption {
  url: string;
  label: string;
}

/** Blog URLs are always published at `/<lang>/blog/<slug>/` with a trailing slash. */
export function postUrls(post: LinkablePost): string[] {
  const urls: string[] = [];
  if (post.slugEs) urls.push(`/es/blog/${post.slugEs}/`);
  if (post.slugEn) urls.push(`/en/blog/${post.slugEn}/`);
  return urls;
}

export function buildInternalLinkAllowlist(posts: LinkablePost[]): InternalLinkOption[] {
  const options: InternalLinkOption[] = STATIC_SITE_PATHS.map((url) => ({ url, label: url }));
  for (const post of posts) {
    if (post.slugEs) {
      options.push({ url: `/es/blog/${post.slugEs}/`, label: post.titleEs || post.slugEs });
    }
    if (post.slugEn) {
      options.push({ url: `/en/blog/${post.slugEn}/`, label: post.titleEn || post.slugEn });
    }
  }
  return options;
}

/** Renders the allowlist as the prompt section the model must choose from. */
export function renderInternalLinkPrompt(allowlist: InternalLinkOption[]): string {
  const lines = allowlist.map((option) => `- ${option.url}`);
  return `
INTERNAL LINKING — ALLOWLIST ONLY (MANDATORY):
The ONLY internal URLs that exist on this site are listed below. Use markdown links
that point exclusively to these exact paths, including the leading and trailing slash.
${lines.join('\n')}

RULES:
- NEVER invent, translate, shorten or "clean up" a URL. A path that is not on this list returns a 404.
- NEVER link to a topic because it sounds related. If the exact article is not above, do not link it.
- Do NOT link to any article inside this same list more than once per language version.
- External links are allowed and welcome (irs.gov, tn.gov, sba.gov, ...). Only internal paths are restricted.
`.trim();
}

const INTERNAL_LINK_PATTERN = /\[([^\]]+)\]\((\/[^)\s]*)\)/g;

/** Normalises a path so `/es/contact` and `/es/contact/` compare equal. */
function normalisePath(url: string): string {
  const withoutQuery = url.split('#')[0]?.split('?')[0] ?? url;
  if (withoutQuery === '/') return '/';
  return withoutQuery.endsWith('/') ? withoutQuery : `${withoutQuery}/`;
}

export interface LinkRepairResult {
  markdown: string;
  fixed: { from: string; to: string }[];
  unwrapped: string[];
}

/**
 * Repairs internal links in one markdown body.
 *
 * - A link that matches an allowlisted path once normalised (e.g. missing the
 *   trailing slash) is rewritten to the canonical allowlisted form.
 * - An unknown path is unwrapped to its anchor text, so the reader keeps the
 *   sentence and nobody gets a 404. The model's guess is discarded, not patched.
 */
export function repairInternalLinks(markdown: string, allowlist: InternalLinkOption[]): LinkRepairResult {
  const byNormalisedPath = new Map<string, string>();
  for (const option of allowlist) {
    byNormalisedPath.set(normalisePath(option.url), option.url);
  }

  const fixed: { from: string; to: string }[] = [];
  const unwrapped: string[] = [];

  const repaired = markdown.replace(INTERNAL_LINK_PATTERN, (match, label: string, url: string) => {
    const canonical = byNormalisedPath.get(normalisePath(url));
    if (canonical) {
      if (canonical !== url) fixed.push({ from: url, to: canonical });
      return `[${label}](${canonical})`;
    }
    unwrapped.push(url);
    return label;
  });

  return { markdown: repaired, fixed, unwrapped };
}
