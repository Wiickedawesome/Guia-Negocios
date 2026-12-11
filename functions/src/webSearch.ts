/**
 * Live web search + query suggestion primitives.
 *
 * One place that knows how to talk to a search backend, shared by the SEO agent
 * skills and by the content generators (which need real sources to ground
 * claims in).
 *
 * Two DIFFERENT operations, deliberately kept apart:
 *   - searchWeb()      → real URLs + snippets. Brave Web Search only.
 *   - suggestQueries() → real search QUERY STRINGS. Google Autocomplete.
 *
 * They are not interchangeable. Brave has no working suggestion endpoint (its
 * /res/v1/suggest path answers with an HTML document, verified 2026-12-11), and
 * a web result's `title` is an article HEADLINE, not a query. Feeding headlines
 * in as keywords is what produced garbage discovery rows in keyword-gaps.
 */

import { getFirestore } from 'firebase-admin/firestore';
import { getSetting } from './seo/config.js';

export interface WebSource {
  title: string;
  url: string;
  snippet: string;
  host: string;
}

const BRAVE_WEB_ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';
const AUTOCOMPLETE_ENDPOINT = 'https://suggestqueries.google.com/complete/search';
const SEARCH_TIMEOUT_MS = 8000;
const SUGGEST_TIMEOUT_MS = 3000;

/** Brave Search API key from settings/admin.braveKey, if saved. */
export async function getBraveKey(): Promise<string | undefined> {
  return getSetting(getFirestore(), 'braveKey');
}

/** True when real URLs can be retrieved (i.e. a Brave key is saved). */
export async function isWebSearchConfigured(): Promise<boolean> {
  return Boolean(await getBraveKey());
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Search the live web. Returns [] when no key is configured or the request
 * fails — never a synthetic hit. Callers that must distinguish "nothing found"
 * from "cannot search" check isWebSearchConfigured() first and report `skipped`.
 */
export async function searchWeb(query: string, count = 10): Promise<WebSource[]> {
  const apiKey = await getBraveKey();
  if (!apiKey) return [];

  const url = `${BRAVE_WEB_ENDPOINT}?q=${encodeURIComponent(query)}&count=${count}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn('[web-search] Brave HTTP', res.status, 'for query:', query);
      return [];
    }
    const json: any = await res.json();
    const results: any[] = Array.isArray(json?.web?.results) ? json.web.results : [];
    return results
      .filter((r) => typeof r?.url === 'string' && r.url.startsWith('http'))
      .map((r) => ({
        title: typeof r.title === 'string' ? r.title : '',
        url: r.url,
        snippet: typeof r.description === 'string' ? r.description : '',
        host: r?.meta_url?.hostname || hostOf(r.url),
      }));
  } catch (err) {
    console.warn('[web-search] Brave request failed:', err);
    return [];
  }
}

export interface SuggestResult {
  suggestions: string[];
  /**
   * False when the endpoint could not be reached or answered with something
   * other than a suggestion list. An EMPTY list with ok:true is a legitimate
   * answer — Google has no completions for plenty of prefixes (verified
   * 2026-12-11: "llc formation knoxville" returns none under hl=es or hl=en).
   */
  ok: boolean;
}

/**
 * Real search-query suggestions for a seed phrase (Google Autocomplete, free,
 * no key). Returns query strings — never article titles — and never invents a
 * keyword when the endpoint fails.
 */
export async function suggestQueries(seed: string, limit = 8): Promise<SuggestResult> {
  const url = `${AUTOCOMPLETE_ENDPOINT}?client=chrome&hl=es&q=${encodeURIComponent(seed)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(SUGGEST_TIMEOUT_MS) });
    if (!res.ok) {
      console.warn('[web-search] suggest HTTP', res.status, 'for seed:', seed);
      return { suggestions: [], ok: false };
    }
    const data: any = await res.json();
    const suggestions: unknown = data?.[1];
    if (!Array.isArray(suggestions)) return { suggestions: [], ok: false };
    return {
      suggestions: suggestions
        .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
        .map((s) => s.trim())
        .slice(0, limit),
      ok: true,
    };
  } catch (err) {
    console.warn('[web-search] suggest request failed:', err);
    return { suggestions: [], ok: false };
  }
}

export interface ResearchBrief {
  queries: string[];
  sources: WebSource[];
  /** False when no Brave key is configured — sources are empty for that reason. */
  searchConfigured: boolean;
}

export interface ResearchOptions {
  /** Results fetched per query (before de-duplication). */
  perQuery?: number;
  /** Hard cap on distinct sources handed to the model. */
  maxSources?: number;
}

const MAX_QUERIES_PER_BRIEF = 4;
const DEFAULT_PER_QUERY = 5;
const DEFAULT_MAX_SOURCES = 8;

/**
 * Retrieve and de-duplicate live sources for one or more queries.
 * Costs no network call at all when no key is configured.
 */
export async function buildResearchBrief(
  queries: string[],
  options: ResearchOptions = {}
): Promise<ResearchBrief> {
  const perQuery = options.perQuery ?? DEFAULT_PER_QUERY;
  const maxSources = options.maxSources ?? DEFAULT_MAX_SOURCES;
  const wanted = queries.filter((q) => q && q.trim() !== '').slice(0, MAX_QUERIES_PER_BRIEF);

  const searchConfigured = await isWebSearchConfigured();
  if (!searchConfigured || wanted.length === 0) {
    return { queries: wanted, sources: [], searchConfigured };
  }

  const seen = new Set<string>();
  const sources: WebSource[] = [];

  for (const query of wanted) {
    if (sources.length >= maxSources) break;
    for (const hit of await searchWeb(query, perQuery)) {
      const dedupeKey = hit.url.replace(/\/+$/, '').toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      sources.push(hit);
      if (sources.length >= maxSources) break;
    }
  }

  return { queries: wanted, sources, searchConfigured };
}

/**
 * Render a brief as a prompt block. Returns '' when there is nothing to cite,
 * so callers can interpolate it unconditionally.
 */
export function formatResearchBrief(brief: ResearchBrief): string {
  if (brief.sources.length === 0) return '';

  const retrieved = new Date().toISOString().slice(0, 10);
  const lines = brief.sources.map(
    (s, i) => `[${i + 1}] ${s.title}\n    ${s.url}\n    ${s.snippet}`.trimEnd()
  );

  return `

LIVE RESEARCH SOURCES — retrieved ${retrieved} by web search for: ${brief.queries.join(' | ')}
${lines.join('\n')}

SOURCE RULES (these override any conflicting instruction above):
- A number, date, name, rate or legal requirement may appear ONLY if it is stated in the sources above.
- When a fact comes from a source, keep its figure exactly as written — do not round, convert or extrapolate.
- If the sources do not state something, write no figure for it and describe the process instead. Never guess.
- The only EXTERNAL URLs you may output are the source URLs above. Never invent, shorten or "correct" a URL.
- Do not mention that you were given sources, and never cite a source for a claim it does not make.`;
}
