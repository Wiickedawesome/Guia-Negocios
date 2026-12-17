/**
 * Brand voice & content policy for GUIA DE NEGOCIOS.
 *
 * Single source of truth: `functions/src/blogContract.ts`. The blog machine
 * (scheduled engine, admin generator, data journalism) and the editor copilot
 * all read the same rules from there; this shim keeps the existing admin
 * import path working.
 */

export {
  BRAND_FACTS,
  getArticleShapePrompt,
  getBrandVoicePrompt,
} from '../../functions/src/blogContract';

export {
  TITLE_MAX_LENGTH,
  TITLE_MIN_LENGTH,
  TITLE_TARGET,
  titleLengthIssues,
} from '../../functions/src/contentQuality';
