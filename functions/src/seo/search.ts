/**
 * Quota-aware wrapper around the shared web-search primitives.
 *
 * The network calls live in ../webSearch.ts so the content generators can use
 * the same backend. This module adds the per-skill quota bookkeeping the agent
 * orchestrator needs (caps + resume cursors) and the Search Console helper.
 *
 * URL search and query suggestion are separate entry points on purpose — see
 * the header of ../webSearch.ts for why they are not interchangeable.
 */

import { getGscSiteUrl } from './config.js';
import { isWebSearchConfigured, searchWeb, suggestQueries, type SuggestResult } from '../webSearch.js';
import type { SkillContext } from './types.js';

export interface SearchHit {
  title: string;
  link: string;
  snippet: string;
  displayLink?: string;
}

export { isWebSearchConfigured };

/**
 * Run a web search, charging 1 quota unit.
 *
 * Returns null when the per-skill cap is exhausted (caller writes a resume
 * cursor and bails), and [] when no search backend is configured or the query
 * failed.
 *
 * It deliberately no longer falls back to Google Autocomplete: those pseudo
 * hits carried `link: ''`, so every consumer filtered them out and the skill
 * still reported `ok` with zero findings. Callers that need query suggestions
 * must use suggestWithQuota(), which returns query strings.
 */
export async function searchWithQuota(
  ctx: SkillContext,
  query: string,
  numResults = 10
): Promise<SearchHit[] | null> {
  if (!ctx.consumeQuery()) return null;
  const hits = await searchWeb(query, numResults);
  // exactOptionalPropertyTypes: displayLink must be absent, not undefined.
  return hits.map((h) => ({
    title: h.title,
    link: h.url,
    snippet: h.snippet,
    ...(h.host ? { displayLink: h.host } : {}),
  }));
}

/**
 * Suggest real search queries for a seed phrase, charging 1 quota unit so the
 * skill cap still bounds total network units. Returns null when the cap is
 * exhausted; otherwise a SuggestResult whose `ok` separates "no completions"
 * from "endpoint failed".
 */
export async function suggestWithQuota(
  ctx: SkillContext,
  seed: string,
  limit = 8
): Promise<SuggestResult | null> {
  if (!ctx.consumeQuery()) return null;
  return suggestQueries(seed, limit);
}

/**
 * Fetch a Search Console searchanalytics page (0 quota units — GSC API is free).
 * Shared helper for rank-history and keyword-gaps skills.
 */
export async function gscQuery(
  db: FirebaseFirestore.Firestore,
  body: {
    startDate: string;
    endDate: string;
    dimensions: string[];
    rowLimit?: number;
    startRow?: number;
    dataState?: string;
  }
): Promise<{ rows: any[]; siteUrl: string }> {
  const siteUrl = await getGscSiteUrl(db);
  const { google } = await import('googleapis');
  const authClient = new google.auth.GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  });
  const searchconsole = google.searchconsole({ version: 'v1', auth: authClient });
  const response = await searchconsole.searchanalytics.query({
    siteUrl,
    requestBody: body,
  });
  return { rows: response.data?.rows ?? [], siteUrl };
}
