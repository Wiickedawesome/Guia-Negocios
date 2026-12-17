/**
 * Shared image fallbacks.
 *
 * The blog surfaces used to fall back to a hardcoded Unsplash photo
 * (`photo-1454165804606`). Because it was the fallback for every post without
 * an explicit image — and the editor stamped it on save — that one photo ended
 * up on 4 of 12 published posts. A branded local asset can be reused without
 * repeating, costs no third-party request, and cannot be rate-limited.
 *
 * The path itself lives in `functions/src/blogContract.ts` so the server blog
 * machine and this client helper share one definition.
 */
export { DEFAULT_COVER_IMAGE } from '../../functions/src/blogContract';
