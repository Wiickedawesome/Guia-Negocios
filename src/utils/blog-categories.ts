/**
 * Blog listing constants and category helpers shared by the build and the
 * client-side listing script.
 *
 * Category keys come from the draft machine (functions/src/blogCategories.ts);
 * labels are read through `useTranslations` from `blog.categories.<key>`.
 */
export {
  BLOG_CATEGORIES,
  normalizeCategory,
  type BlogCategory,
} from '../../functions/src/blogCategories';

/** Posts rendered per listing page: page 1 = featured + 9 cards, later pages = 10 cards. */
export const BLOG_PAGE_SIZE = 10;

/** Total listing pages for a post count (always at least 1). */
export function getBlogPageCount(totalPosts: number): number {
  return Math.max(1, Math.ceil(totalPosts / BLOG_PAGE_SIZE));
}
