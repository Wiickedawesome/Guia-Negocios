/**
 * Internal-link allowlist + repair for AI-generated articles.
 *
 * Single source of truth: `functions/src/internalLinks.ts`. This shim keeps
 * the existing `src/utils/internal-links` import path for admin pages while
 * the blog machine on the server imports the same implementation directly.
 */

export {
  STATIC_SITE_PATHS,
  postUrls,
  buildInternalLinkAllowlist,
  renderInternalLinkPrompt,
  repairInternalLinks,
  type LinkablePost,
  type InternalLinkOption,
  type LinkRepairResult,
} from '../../functions/src/internalLinks';
