/**
 * Stock-image selection with a shared "already used" registry.
 *
 * The old `fetchCoverImage` always returned `photos[0]` for a search term and
 * never looked at what earlier drafts had used, so identical or merely similar
 * terms resolved to the same top hit. Measured 2026-12-11 across the 12
 * published posts: 22 body-image references but only 12 distinct photos, one
 * photo appearing 5 times (4 in bodies + 1 cover). The `usedImages` collection
 * already existed and the admin editor already wrote to it — the scheduled
 * generator just never read it.
 *
 * This module is the single place that:
 *   1. knows which photos every content surface has already published,
 *   2. rejects off-topic stock results,
 *   3. picks an unused photo instead of always the first one, and
 *   4. records what it picked so the next run avoids it.
 */

import { getFirestore } from 'firebase-admin/firestore';

const PEXELS_API = 'https://api.pexels.com/v1/search';
const UNSPLASH_API = 'https://api.unsplash.com/search/photos';
const FETCH_TIMEOUT_MS = 8000;
const RESULTS_PER_PAGE = 20;
const MAX_PAGES = 2;

/**
 * Subjects that are never appropriate for a business/tax article however well
 * they match a keyword. Ported from the admin-side pool so the scheduled
 * generator applies the same filter — a sales-tax post once shipped a bullring
 * photo because nothing better matched.
 */
const OFF_TOPIC_PHOTO_PATTERN =
  /\b(bullfight|bullring|toros|matador|plaza de toros|stadium|football|soccer|basketball|concert|festival|parade|landmark|cathedral|castle|sunset|sunrise|beach|mountain|wildlife|animal|flower|food|recipe|wedding|fashion|model|portrait of a woman smiling)\b/i;

export function isOffTopicPhoto(text: string): boolean {
  return OFF_TOPIC_PHOTO_PATTERN.test(text);
}

export interface StockPhoto {
  url: string;
  alt: string;
  credit: string;
  /** Registry key used for de-duplication. */
  key: string;
}

/**
 * Stable identity for a stock photo, shared by every surface so the admin
 * editor's registry and the scheduled generator cannot disagree.
 */
export function imageKey(url: string): string {
  const unsplash = url.match(/photo-([a-zA-Z0-9_-]+)/);
  if (unsplash) return unsplash[1] ?? '';
  const pexels = url.match(/photos\/(\d+)/);
  if (pexels) return `pexels-${pexels[1]}`;
  return url.split('?')[0] ?? url;
}

interface StockKeys {
  pexelsKey?: string | undefined;
  unsplashKey?: string | undefined;
}

/**
 * Every photo already published anywhere, keyed the same way as imageKey().
 *
 * Reads the `usedImages` registry AND the live content, because the registry
 * only ever saw what the admin editor picked — posts written by the scheduled
 * engine were never registered.
 */
export async function loadUsedImageKeys(): Promise<Set<string>> {
  const used = new Set<string>();
  const db = getFirestore();

  try {
    const registry = await db.collection('usedImages').limit(2000).get();
    registry.forEach((doc) => {
      const data = doc.data();
      if (data?.photoId) used.add(String(data.photoId));
      if (typeof data?.url === 'string' && data.url) used.add(imageKey(data.url));
    });
  } catch (err) {
    console.warn('[images] could not read usedImages registry:', err);
  }

  const collectFromHtml = (html: unknown): void => {
    if (typeof html !== 'string' || html === '') return;
    for (const match of html.matchAll(/https:\/\/(?:images\.unsplash\.com\/photo-[a-zA-Z0-9_-]+|images\.pexels\.com\/photos\/\d+)/g)) {
      used.add(imageKey(match[0]));
    }
  };

  try {
    const blogs = await db.collection('blogs').limit(500).get();
    blogs.forEach((doc) => {
      const data = doc.data();
      if (typeof data?.featuredImage === 'string' && data.featuredImage) {
        used.add(imageKey(data.featuredImage));
      }
      collectFromHtml(data?.contentEs);
      collectFromHtml(data?.contentEn);
      collectFromHtml(data?.content);
    });
  } catch (err) {
    console.warn('[images] could not read blogs for used images:', err);
  }

  try {
    const pages = await db.collection('landingPages').limit(200).get();
    pages.forEach((doc) => collectFromHtml(doc.data()?.html));
  } catch (err) {
    console.warn('[images] could not read landingPages for used images:', err);
  }

  return used;
}

/** Record a chosen photo so no later run picks it again. */
export async function recordUsedImage(photo: StockPhoto, topic: string, provider: string): Promise<void> {
  try {
    await getFirestore().collection('usedImages').add({
      photoId: photo.key,
      url: photo.url,
      alt: photo.alt,
      topic: topic.slice(0, 200),
      blogId: '',
      provider,
      usedAt: new Date(),
    });
  } catch (err) {
    console.warn('[images] could not record used image:', err);
  }
}

interface Candidate {
  key: string;
  url: string;
  alt: string;
  credit: string;
  provider: 'pexels' | 'unsplash';
}

async function searchPexels(term: string, apiKey: string, page: number): Promise<Candidate[]> {
  const url = `${PEXELS_API}?query=${encodeURIComponent(term)}&per_page=${RESULTS_PER_PAGE}&page=${page}&orientation=landscape`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: apiKey },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn('[images] Pexels HTTP', res.status, 'for:', term);
      return [];
    }
    const data: any = await res.json();
    const photos: any[] = Array.isArray(data?.photos) ? data.photos : [];
    return photos
      .map((photo): Candidate | null => {
        const src = photo?.src?.landscape || photo?.src?.large2x || photo?.src?.large;
        if (typeof src !== 'string' || !src.startsWith('http')) return null;
        return {
          key: imageKey(src),
          url: src,
          alt: typeof photo.alt === 'string' && photo.alt.trim() ? photo.alt.trim() : term,
          credit: `Photo by ${photo.photographer || 'Pexels contributor'} on Pexels`,
          provider: 'pexels',
        };
      })
      .filter((c): c is Candidate => c !== null);
  } catch (err) {
    console.warn('[images] Pexels request failed:', err);
    return [];
  }
}

async function searchUnsplash(term: string, accessKey: string, page: number): Promise<Candidate[]> {
  const url = `${UNSPLASH_API}?query=${encodeURIComponent(term)}&per_page=${RESULTS_PER_PAGE}&page=${page}&orientation=landscape`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Client-ID ${accessKey}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn('[images] Unsplash HTTP', res.status, 'for:', term);
      return [];
    }
    const data: any = await res.json();
    const results: any[] = Array.isArray(data?.results) ? data.results : [];
    return results
      .map((photo): Candidate | null => {
        const base = photo?.urls?.regular || photo?.urls?.full;
        if (typeof base !== 'string' || !base.startsWith('http')) return null;
        const withSize = `${base}&w=1200&q=80&auto=format&fit=crop`;
        return {
          key: imageKey(withSize),
          url: withSize,
          alt: photo?.alt_description || photo?.description || term,
          credit: `Photo by ${photo?.user?.name || 'Unsplash contributor'} on Unsplash`,
          provider: 'unsplash',
        };
      })
      .filter((c): c is Candidate => c !== null);
  } catch (err) {
    console.warn('[images] Unsplash request failed:', err);
    return [];
  }
}

export interface FetchPhotoOptions extends StockKeys {
  /** Keys already chosen for this article or by earlier runs. */
  exclude?: Set<string> | undefined;
}

/**
 * Find a photo for `searchTerm` that has not been published yet.
 *
 * Returns null only when both providers fail outright — callers keep their own
 * fallback image. De-duplication is best-effort by design: if every result for
 * a term is already used, a repeat beats a missing image, and that is logged.
 */
export async function fetchStockPhoto(
  searchTerm: string,
  options: FetchPhotoOptions,
): Promise<StockPhoto | null> {
  const term = searchTerm.trim();
  if (term === '') return null;

  const exclude = options.exclude ?? new Set<string>();
  const seen = new Set<string>();
  const rejected: Candidate[] = [];
  let reachable = false;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batches: Candidate[][] = [];
    if (options.pexelsKey) batches.push(await searchPexels(term, options.pexelsKey, page));
    // Unsplash is the fallback provider, so only query page 1 of it per page.
    if (options.unsplashKey) batches.push(await searchUnsplash(term, options.unsplashKey, page));

    for (const batch of batches) {
      if (batch.length > 0) reachable = true;
      for (const candidate of batch) {
        if (seen.has(candidate.key)) continue;
        seen.add(candidate.key);
        if (isOffTopicPhoto(`${candidate.alt} ${term}`)) continue;
        if (exclude.has(candidate.key)) {
          rejected.push(candidate);
          continue;
        }
        return { url: candidate.url, alt: candidate.alt, credit: candidate.credit, key: candidate.key };
      }
    }
  }

  if (rejected.length > 0) {
    const fallback = rejected[0];
    if (!fallback) return null;
    console.warn(`[images] every result for "${term}" was already used; repeating one instead of shipping no image.`);
    return { url: fallback.url, alt: fallback.alt, credit: fallback.credit, key: fallback.key };
  }

  if (!reachable) {
    console.warn('[images] no stock provider responded for:', term);
  }
  return null;
}
