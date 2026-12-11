/**
 * Keyword gaps skill (Tuesday).
 *
 * Pass 1 — striking distance: GSC queries ranked 11-30 with >=10 impressions in
 * the last 28d that aren't already tracked in /keywords.
 * Pass 2 — discovery: Google Autocomplete expansion of seed queries, which
 * returns real QUERY STRINGS. It must not use web search results for this: a
 * result's `title` is an article headline ("Cómo Crear una LLC en Tennessee
 * en 2026: Guía Completa"), which is not a searchable keyword.
 * Writes to /keyword-gaps (bilingual: ES and EN keywords share the same pass).
 */

import { getFirestore } from 'firebase-admin/firestore';
import { gscQuery, suggestWithQuota } from './search.js';
import type { SkillContext, SkillResult } from './types.js';

const STRIKING_MIN_POSITION = 11;
const STRIKING_MAX_POSITION = 30;
const STRIKING_MIN_IMPRESSIONS = 10;

const SEED_QUERIES = [
  'crear llc en tennessee',
  'abrir negocio en tennessee',
  'llc formation knoxville',
  'itin number knoxville',
  'asesoria de negocios knoxville',
  'business credit hispanic knoxville',
];

export async function runKeywordGaps(ctx: SkillContext): Promise<SkillResult> {
  const db = getFirestore();
  const findings: { id: string; data: Record<string, unknown> }[] = [];

  // Existing tracked keyword set (from admin keywords page collection)
  const existing = new Set<string>();
  try {
    const snap = await db.collection('keywords').get();
    snap.forEach((d: { data(): any }) => {
      const kw = d.data()?.keyword || d.data()?.keys?.[0];
      if (typeof kw === 'string') existing.add(kw.toLowerCase());
    });
  } catch { /* keywords collection may not exist yet */ }

  // ── Pass 1: striking distance from GSC (28 days) ──
  try {
    const endDate = new Date().toISOString().split('T')[0];
    const startDate = new Date(Date.now() - 28 * 86_400_000).toISOString().split('T')[0];
    const { rows } = await gscQuery(db, { startDate, endDate, dimensions: ['query'], rowLimit: 200, dataState: 'all' } as any);
    for (const r of rows) {
      const keyword = r.keys?.[0] || '';
      const position = r.position || 0;
      const impressions = r.impressions || 0;
      if (!keyword || existing.has(keyword.toLowerCase())) continue;
      if (position < STRIKING_MIN_POSITION || position > STRIKING_MAX_POSITION) continue;
      if (impressions < STRIKING_MIN_IMPRESSIONS) continue;
      findings.push({
        id: `striking__${keyword.toLowerCase().replace(/\s+/g, '_')}`.slice(0, 200),
        data: {
          type: 'striking-distance',
          keyword,
          position,
          impressions,
          clicks: r.clicks ?? 0,
          updatedAt: new Date(),
          createdAt: new Date(),
        },
      });
      existing.add(keyword.toLowerCase());
    }
  } catch (err) {
    console.warn('[keyword-gaps] GSC striking-distance pass failed:', err);
  }

  // ── Pass 2: discovery via real query suggestions (Google Autocomplete) ──
  let found = 0;
  let suggestionFailures = 0;
  for (const seed of SEED_QUERIES) {
    if (!ctx.hasQuota()) break;
    const result = await suggestWithQuota(ctx, seed, 8);
    if (result === null) break; // quota exhausted
    // An empty but successful answer means Google has no completions for this
    // prefix; only an unreachable/failed endpoint counts as a skipped pass.
    if (!result.ok) {
      suggestionFailures++;
      continue;
    }
    for (const suggestion of result.suggestions) {
      const kw = suggestion.trim();
      if (kw.length < 3 || existing.has(kw.toLowerCase())) continue;
      findings.push({
        id: `discovery__${kw.toLowerCase().replace(/\s+/g, '_')}`.slice(0, 200),
        data: {
          type: 'discovery',
          keyword: kw,
          source: ctx.skill,
          seed,
          updatedAt: new Date(),
          createdAt: new Date(),
        },
      });
      existing.add(kw.toLowerCase());
      found++;
    }
  }

  // Write all findings
  let written = 0;
  let writeErrors = 0;
  for (const f of findings) {
    try {
      await db.collection('keyword-gaps').doc(f.id).set(
        {
          ...f.data,
          findingId: f.id,
          updatedAt: new Date(),
        },
        { merge: true }
      );
      written++;
    } catch (err) {
      writeErrors++;
      console.warn('[keyword-gaps] write failed:', err);
    }
  }

  const discoveryUnavailable = found === 0 && suggestionFailures === SEED_QUERIES.length;

  let status: SkillResult['status'] = 'ok';
  let error: string | undefined;
  if (writeErrors > 0) {
    status = 'partial';
    error = `${writeErrors} of ${findings.length} keyword-gap writes failed`;
  } else if (discoveryUnavailable) {
    // Never report plain success when a whole pass could not run.
    status = 'skipped';
    error = 'Query suggestion endpoint returned nothing for every seed; discovery pass did not run.';
  }

  return {
    status,
    ...(error ? { error } : {}),
    findings: written,
    queriesUsed: ctx.queriesUsed(),
    summary: {
      striking: findings.filter((f) => f.data.type === 'striking-distance').length,
      discovery: found,
      written,
    },
  };
}
