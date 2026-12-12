import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { Type } from "@google/genai";
import { fetchStockPhoto, imageKey, loadUsedImageKeys, recordUsedImage } from "./images.js";
import { auditArticle, countWords, isSourcesHeading, WORD_MAX as ARTICLE_MAX_WORDS, WORD_MIN as ARTICLE_MIN_WORDS } from "./contentQuality.js";

/**
 * Measured 2026-12-11: the model produced 22,065 output tokens (11,736 words)
 * with finishReason STOP and no ceiling at all, so length was never an API
 * limit — it was the old "2,000-3,500 words per language" instruction, which
 * the engine also consistently failed to reach (published average 1,412 ES /
 * 1,496 EN, 8 of 12 Spanish bodies under 2,000).
 *
 * Both languages used to share ONE response as delimiter blocks, so each got
 * half the budget and one bad delimiter lost the pair. Each language now has
 * its own call and its own full output allowance.
 */
const ARTICLE_MAX_OUTPUT_TOKENS = 24576;

interface CoverImage {
  url: string;
  alt: string;
  credit: string;
}

/**
 * Resolve one stock photo. Kept as a named export because the data-journalism
 * job uses it, but the selection logic lives in images.ts so every surface
 * shares one de-duplication registry (see the module header there).
 */
export async function fetchCoverImage(
  searchTerm: string,
  pexelsKey: string | undefined,
  unsplashKey: string | undefined,
  options: { exclude?: Set<string> } = {},
): Promise<CoverImage | null> {
  const photo = await fetchStockPhoto(searchTerm, {
    pexelsKey,
    unsplashKey,
    exclude: options.exclude,
  });
  if (!photo) return null;
  return { url: photo.url, alt: photo.alt, credit: photo.credit };
}

async function getSetting(db: FirebaseFirestore.Firestore, key: string): Promise<string | undefined> {
  try {
    const snap = await getFirestore().collection("settings").doc("admin").get();
    const val = snap.exists ? snap.data()?.[key] : undefined;
    return typeof val === "string" && val.trim() ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

export const scheduledContentEngine = onSchedule({
  schedule: "every wednesday 04:00",
  timeoutSeconds: 540,
  memory: "1GiB"
}, async (event) => {
  console.log("Starting Content Engine (draft-only, human review required)...");
  try {
    const db = getFirestore();

    // The service account is a Full user ONLY on the Domain property.
    // The URL-prefix property is separate in GSC and denies access.
    let gscUrl = "sc-domain:guianegocios.net";
    try {
      const settingsDoc = await db.collection("settings").doc("admin").get();
      const stored = settingsDoc.exists ? settingsDoc.data()?.gscUrl : "";
      if (typeof stored === "string" && stored.trim()) {
        gscUrl = stored.trim();
      }
    } catch (e) {
      console.warn("Could not fetch gscUrl from settings, defaulting to sc-domain:guianegocios.net");
    }
    const pexelsKey = await getSetting(db, "pexelsKey");
    const unsplashKey = await getSetting(db, "unsplashKey");

    const { google } = await import("googleapis");
    const authClient = new google.auth.GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
    });
    const searchconsole = google.searchconsole({ version: "v1", auth: authClient });

    const endDate = new Date().toISOString().split("T")[0];
    const startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

    // 1. Find near-miss keyword opportunities.
    //
    // Measured against live GSC for 2026-11-11..2026-12-11 (118 queries):
    //   pos 11-25, impressions >= 10  -> 0 matches   <- the old filter, every run
    //   pos 11-25, impressions >=  5  -> 8 matches
    //   pos 11-30, impressions >=  3  -> 18 matches
    // The old thresholds were unreachable at this site's traffic volume, so the
    // engine logged "No Page 2 keywords found" and returned before generating
    // anything — it had never produced a single draft. Thresholds are now
    // constants with their measurement next to them, and the run reports how
    // many candidates it saw so a future silence is diagnosable from the log.
    const MIN_IMPRESSIONS = 3;
    const MIN_POSITION = 11;
    const MAX_POSITION = 30;

    const response = await searchconsole.searchanalytics.query({
      siteUrl: gscUrl,
      requestBody: {
        startDate,
        endDate,
        dimensions: ["query"],
        rowLimit: 500,
        dataState: "all",
      },
    } as any);

    const rows = response.data?.rows || [];
    const page2Keywords = rows.filter((row: any) => {
      const position = row.position || 0;
      const impressions = row.impressions || 0;
      return position >= MIN_POSITION && position <= MAX_POSITION && impressions >= MIN_IMPRESSIONS;
    });

    console.log(
      `GSC window ${startDate}..${endDate}: ${rows.length} queries, ` +
      `${page2Keywords.length} in position ${MIN_POSITION}-${MAX_POSITION} with >=${MIN_IMPRESSIONS} impressions.`
    );

    if (page2Keywords.length === 0) {
      console.log("No near-miss keywords found for content generation.");
      return;
    }

    // Sort by impressions descending to find the best opportunity
    page2Keywords.sort((a: any, b: any) => (b.impressions || 0) - (a.impressions || 0));
    const targetKeywordRow = page2Keywords[0];
    if (!targetKeywordRow) return;
    const targetKeyword = targetKeywordRow.keys?.[0] || "";

    console.log(`Selected target keyword: "${targetKeyword}" (Pos: ${targetKeywordRow.position}, Impr: ${targetKeywordRow.impressions})`);

    // 2. Prevent duplicate articles for the same keyword
    const existingBlogs = await db.collection("blogs").where("targetKeyword", "==", targetKeyword).get();
    if (!existingBlogs.empty) {
      console.log(`Blog for keyword "${targetKeyword}" already exists. Skipping.`);
      return;
    }

    // --- Phase 3: Programmatic Internal Linking ---
    let relatedLinksText = "";
    // The model must choose from real URLs only; anything else it writes is
    // unwrapped below so a guess can never ship as a 404.
    const allowedInternalPaths = new Set(["/es/contact/", "/en/contact/"]);
    try {
      const { generateEmbeddingWithAi } = await import("./ai.js");
      const queryVector = await generateEmbeddingWithAi(targetKeyword);
      const nearestSnap = await db.collection("blogs").findNearest("embedding", FieldValue.vector(queryVector), { limit: 3, distanceMeasure: "COSINE" }).get();
      // Blogs store titleEs/titleEn and slugEs/slugEn — there is no `title` or
      // `slug` field, so the old label rendered "- [undefined](undefined)".
      const relatedLinks = nearestSnap.docs
        .map((doc: FirebaseFirestore.QueryDocumentSnapshot) => {
          const data = doc.data();
          const langCode = data.language === "en" ? "en" : "es";
          const label = langCode === "en" ? data.titleEn || data.titleEs : data.titleEs || data.titleEn;
          const slug = langCode === "en" ? data.slugEn || data.slugEs : data.slugEs || data.slugEn;
          return slug ? `- [${label || slug}](/${langCode}/blog/${slug})` : null;
        })
        .filter((line): line is string => Boolean(line));
      if (relatedLinks.length > 0) {
        relatedLinksText = `\n\nInternal Linking Requirements:\nOrganically weave markdown hyperlinks to these related articles into relevant paragraphs (never list them at the end):\n${relatedLinks.join("\n")}`;
        for (const line of relatedLinks) {
          const linkPath = line.match(/\(([^)]+)\)$/)?.[1];
          if (linkPath) allowedInternalPaths.add(linkPath);
        }
      }
    } catch (e) {
      console.warn("Vector search skipped for internal links:", e);
    }

    // 4. Generate the draft (human review required)
    const { generateContentWithAi } = await import("./ai.js");

    // --- Phase 4: Live research grounding ---
    // The model's own recall is the fabrication risk, so give it real dated
    // sources to write from. formatResearchBrief() returns "" when no search
    // backend is configured, which degrades cleanly to the previous prompt.
    const { buildResearchBrief, formatResearchBrief } = await import("./webSearch.js");
    const research = await buildResearchBrief([targetKeyword], { perQuery: 5, maxSources: 8 });
    const researchSection = formatResearchBrief(research);
    if (research.searchConfigured && research.sources.length === 0) {
      console.warn("Content engine: web search configured but returned no sources for", targetKeyword);
    }

    // The "Fuentes Oficiales" section must not become a list of guessed URLs.
    const sourcesRule = research.sources.length > 0
      ? `with 4-6 links — use the URLs under LIVE RESEARCH SOURCES first, and name the official authorities (IRS.gov, sos.tn.gov, sba.gov, tn.gov/revenue) only at their real domain root.`
      : `with 4-6 verified links (IRS.gov, sos.tn.gov, sba.gov, tn.gov/revenue, dnb.com).`;

    const brandRules = `
You are the lead bilingual SEO/AEO/GEO strategist and executive editor for GUIA DE NEGOCIOS, a bilingual (Spanish/English) business consultancy headquartered in Knoxville, Tennessee, serving Hispanic entrepreneurs nationwide and internationally.

VOICE & BRAND:
- Warm but authoritative bilingual advisor. Address readers as "usted" in Spanish. No emojis anywhere.
- Bilingual parity: ES and EN versions must be equal in depth — native writing, not translation flavor.
- Trust signals: real dollar amounts, IRS/SBA form numbers, filing timelines, official citations. Zero invented statistics.
- COLOUR PALETTE LOCK: the article body is markdown and contains no HTML or CSS, so no hex codes and no Tailwind colour classes appear in it at all. If a sentence must name a colour, the only permitted values are #1B4E2B, #F0C850, #1A2E35, #F2F7F4, #1E2A2F and #D92D3C. Blues (#2563EB, #3B82F6), violets (#7C3AED) and every other hex are forbidden.
- INTERNAL LINKS: the ONLY internal URLs you may write are the ones listed under "Internal Linking Requirements" below, plus /es/contact/ and /en/contact/. Never invent, translate or shorten a path — anything else returns a 404 on the live site.
- Nationwide scope with Knoxville roots; closing CTA mentions both.
- Never claim to be a law firm or CPA; say "we guide you and connect you with licensed professionals" for legal/tax filing topics.

ARTICLE SPECIFICATION:
- ${ARTICLE_MIN_WORDS}-${ARTICLE_MAX_WORDS} words. This is a hard floor, not a suggestion: an article below ${ARTICLE_MIN_WORDS} words is rejected. Short paragraphs (2-3 sentences max).
- Depth comes from specifics, not padding: named forms, exact filing steps, real deadlines, worked examples with numbers taken from the sources, common mistakes with their actual consequence, and a "when to get professional help" section. Never pad with restated introductions or generic filler.
- SHAPE: under every H2 the FIRST sentence must answer the heading, with no warm-up. Every H2 must carry a fact (a number, a deadline, a form name or a worked example) that appears nowhere else in the article; if a section could be deleted without losing a fact, replace it with one that earns its place.
- AEO: immediately under each H2, a 1-2 sentence direct-answer definition (optimized for Google AI Overviews / Perplexity / ChatGPT).
- Structure: hook intro (2-3 short paragraphs, bold keywords, then '---'), numbered key-point breakdowns with bold leads, markdown comparison table, a worked examples section, an errors-to-avoid section (with real penalties), closing CTA to /es/contact/ and /en/contact/, and the official-sources section ${sourcesRule}
- Embed exactly 2 image placeholders using these EXACT tokens, with your own alt text written in the article's language: ![descripción breve](IMG_SLOT_1) and ![descripción breve](IMG_SLOT_2)
- MARKDOWN ONLY: write no HTML of any kind (no <div>, <table>, <svg>, style="", class="", no Tailwind utilities), no ASCII or box-character diagrams, and no code fences. Visual variety comes from markdown forms only: comparison tables, data tables, bold-lead step lists, definition lists, and at most one blockquote callout. One visual element per H2 section at most, and never two consecutive H2 sections that each carry a table.${researchSection}${relatedLinksText}`;

    const topicLine = `Topic (real Search Console opportunity, position ${Math.round(targetKeywordRow.position ?? 0)}, ${targetKeywordRow.impressions ?? 0} monthly impressions): "${targetKeyword}"`;

    /**
     * Metadata is a small structured call so the article calls can return plain
     * markdown. The old single call returned metadata AND two full articles as
     * delimiter blocks, which is why one bad delimiter lost both languages and
     * why neither language got a full budget.
     */
    const metaText = await generateContentWithAi(
      `${topicLine}

Return ONLY this metadata. Write nothing else, no prose, no markdown fences.
Fields: titleEs and titleEn must EACH be 40-54 characters (the site appends a 16-character brand suffix, and titles over 70 rendered characters are flagged). metaDescEs and metaDescEn must each be 150-160 characters. Provide 4 keywords and a 2-4 word English photo search term.`,
      {
        systemInstruction: brandRules,
        responseMimeType: "application/json",
        temperature: 0.3,
        maxOutputTokens: 2048,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            titleEs: { type: Type.STRING },
            titleEn: { type: Type.STRING },
            slugEs: { type: Type.STRING },
            slugEn: { type: Type.STRING },
            metaDescEs: { type: Type.STRING },
            metaDescEn: { type: Type.STRING },
            keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            imageSearch: { type: Type.STRING },
          },
          required: ["titleEs", "titleEn", "slugEs", "slugEn", "metaDescEs", "metaDescEn", "keywords", "imageSearch"],
          propertyOrdering: ["titleEs", "titleEn", "slugEs", "slugEn", "metaDescEs", "metaDescEn", "keywords", "imageSearch"],
        },
      },
    );

    let meta: Record<string, any> = {};
    try {
      meta = JSON.parse(metaText);
    } catch {
      console.error("Content engine: metadata response was not JSON. Length:", metaText.length);
      return;
    }

    /** One language version, one call, one full output budget. */
    const writeArticle = async (lang: "es" | "en", outline: string): Promise<string> => {
      const languageSpec = lang === "es"
        ? `Write the SPANISH version. Address the reader as "usted". Use the H2 section "## Fuentes Oficiales y Recursos Consultados" for sources.`
        : `Write the ENGLISH version. Native English, not a translation. Match the Spanish version's section structure. Use the H2 section "## Official Sources & Authoritative References" for sources.`;
      const outlineSpec = outline
        ? `\nThe Spanish version uses these sections. Cover the same ground in the same order:\n${outline}\n`
        : "";

      return generateContentWithAi(
        `${topicLine}
${outlineSpec}
${languageSpec}

Return ONLY the finished markdown article. No preamble, no explanation, no code fences — the entire response is the article body.`,
        {
          systemInstruction: brandRules,
          temperature: 0.25,
          maxOutputTokens: ARTICLE_MAX_OUTPUT_TOKENS,
        },
      );
    };

    const headingsOf = (markdown: string): string =>
      [...markdown.matchAll(/^##\s+(.+)$/gm)].map((m) => `- ${m[1]}`).join("\n");

    let contentEs = (await writeArticle("es", "")).trim();
    let contentEn = (await writeArticle("en", headingsOf(contentEs))).trim();

    /**
     * Never ship a short article silently. If a version comes in under the
     * floor, ask for the missing depth once and re-measure. The old path never
     * measured length at all, so 414-word stubs were saved as if they were
     * finished articles.
     *
     * The extra sections go BEFORE the official-sources block. Appending to the
     * very end stranded sources in the middle of the article, which is a
     * visible defect that shipped once and must not ship again.
     */
    const extendIfShort = async (markdown: string, lang: "es" | "en"): Promise<string> => {
      let body = markdown;
      if (countWords(body) >= ARTICLE_MIN_WORDS) return body;

      console.warn(`Content engine: ${lang} version is ${countWords(body)} words, extending.`);
      const extra = await generateContentWithAi(
        `${topicLine}

The following ${lang === "es" ? "Spanish" : "English"} article was written but is too short. Add depth with NEW H2 sections carrying new material — more specifics, more worked examples, more filing detail. Do NOT repeat or rewrite what already exists, and do not add an introduction or a conclusion.

Hard rules:
- Output ONLY the new markdown sections (starting with an H2). No preamble, no closing line.
- Do NOT write external URLs. Do not invent links of any kind.
- Do NOT draw ASCII diagrams with box characters, do NOT write HTML, and do NOT use code fences. Carry the detail in prose, a markdown table, or a bold-lead list instead.
- Do not add a sources/references section — the article already has one.

CURRENT ARTICLE:
${body}`,
        { systemInstruction: brandRules, temperature: 0.25, maxOutputTokens: ARTICLE_MAX_OUTPUT_TOKENS },
      );
      return insertBeforeSources(body, extra);
    };

    contentEs = await extendIfShort(contentEs, "es");
    contentEn = await extendIfShort(contentEn, "en");

    const esAudit = auditArticle(contentEs, { allowedInternalPaths, expectImageSlots: true });
    const enAudit = auditArticle(contentEn, { allowedInternalPaths, expectImageSlots: true });
    const auditViolations = [
      ...esAudit.violations.map((v) => `es ${v}`),
      ...enAudit.violations.map((v) => `en ${v}`),
    ];
    console.log(`Content engine: es ${esAudit.words} words, en ${enAudit.words} words, ${auditViolations.length} violation(s)`);

    const parsed: Record<string, any> = {
      titleEs: meta.titleEs,
      titleEn: meta.titleEn,
      slugEs: meta.slugEs,
      slugEn: meta.slugEn,
      metaDescEs: meta.metaDescEs,
      metaDescEn: meta.metaDescEn,
      keywords: Array.isArray(meta.keywords) ? meta.keywords : [],
      imageSearch: meta.imageSearch,
      contentEs,
      contentEn,
    };
    if (!parsed.contentEs || !parsed.contentEn) {
      console.error("Content engine: a language version came back empty.");
      return;
    }

    // 5. Resolve real stock images, never reusing a published photo.
    // The previous version asked Pexels for `photos[0]` three times with
    // near-identical terms and never consulted the usedImages registry, so
    // covers repeated across posts and body slots collided with each other.
    const imageSearch = parsed.imageSearch || targetKeyword;
    const usedImages = await loadUsedImageKeys();
    const excluded = new Set<string>(usedImages);

    const takeImage = async (term: string): Promise<CoverImage | null> => {
      const photo = await fetchCoverImage(term, pexelsKey, unsplashKey, { exclude: excluded });
      if (photo) {
        // Reserve immediately: the next slot in this same article must differ.
        excluded.add(imageKey(photo.url));
      }
      return photo;
    };

    let cover = await takeImage(imageSearch);
    if (!cover) {
      cover = {
        url: "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=1200&q=80",
        alt: imageSearch,
        credit: "Unsplash",
      };
    } else {
      await recordUsedImage({ ...cover, key: imageKey(cover.url) }, targetKeyword, "content-engine");
    }

    // Slots are filled sequentially so slot 2 cannot repeat slot 1.
    const bodyImages = [
      await takeImage(`${imageSearch} paperwork`),
      await takeImage(`${imageSearch} workplace`),
    ];
    for (const photo of bodyImages) {
      if (photo) await recordUsedImage({ ...photo, key: imageKey(photo.url) }, targetKeyword, "content-engine");
    }
    bodyImages.forEach((img, i) => {
      if (!img) return;
      const slot = new RegExp(`!\\[([^\\]]*)\\]\\(IMG_SLOT_${i + 1}\\)`, "g");
      const fill = (_match: string, alt: string): string => `![${alt || img.alt}](${img.url})`;
      contentEs = contentEs.replace(slot, fill);
      contentEn = contentEn.replace(slot, fill);
    });

    // Unwrap any internal link the model invented (keep the anchor text).
    const keepAllowedLinks = (markdown: string): string =>
      markdown.replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (match, label: string, path: string) => {
        const normalised = path === "/" ? path : path.replace(/\/$/, "") + "/";
        return allowedInternalPaths.has(normalised) ? `[${label}](${normalised})` : label;
      });
    contentEs = keepAllowedLinks(contentEs);
    contentEn = keepAllowedLinks(contentEn);

    // 6. Save as DRAFT for human review (never auto-publish)
    const publishDate = new Date().toISOString().split("T")[0];
    await db.collection("blogs").add({
      titleEs: parsed.titleEs || targetKeyword,
      titleEn: parsed.titleEn || targetKeyword,
      slugEs: parsed.slugEs || slugify(targetKeyword),
      slugEn: parsed.slugEn || slugify(targetKeyword),
      contentEs,
      contentEn,
      // `metaDesc` is the English base field; /es/ pages read `metaDescEs`.
      metaDesc: parsed.metaDescEn || parsed.metaDesc || "",
      metaDescEs: parsed.metaDescEs || "",
      keywords: parsed.keywords || [targetKeyword],
      featuredImage: cover.url,
      imageCredit: cover.credit,
      targetKeyword,
      gscPositionAtDraft: Math.round(targetKeywordRow.position || 0),
      gscImpressionsAtDraft: targetKeywordRow.impressions || 0,
      // Audit trail: the exact live sources the draft was written from, so a
      // reviewer can check any claim instead of trusting the model.
      researchSources: research.sources.map((s) => ({ title: s.title, url: s.url, host: s.host })),
      researchQueries: research.queries,
      // Quality gate result, stored so a reviewer sees the failures on the
      // draft itself instead of having to re-read both language versions.
      wordCountEs: esAudit.words,
      wordCountEn: enAudit.words,
      qualityIssues: auditViolations,
      author: "Guia Negocios Team",
      authorAvatar: "/images/team-avatar.webp",
      // Derived, not hardcoded: a 4,000-word article claimed 9 minutes when
      // this was a constant. 200 wpm is the usual long-form reading estimate.
      readTime: Math.max(1, Math.round(esAudit.words / 200)),
      language: "es",
      status: "Draft",
      publishDate,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      views: 0,
    });

    console.log(`Draft saved for "${targetKeyword}" — awaiting human review in /admin/blog.`);
  } catch (error: any) {
    console.error("scheduledContentEngine error:", error);
  }
});

/**
 * parseDelimited() lived here and recovered fields from ===KEY=== blocks. It was
 * removed when metadata moved to a schema-enforced JSON call: a hand-written
 * parser existed only to repair output we never constrained.
 */
function slugify(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * Put extra sections immediately BEFORE the official-sources block, so sources
 * stay the last H2. Appending to the end stranded them mid-article once; this
 * is the fix for that class of defect, not a cosmetic preference.
 */
function insertBeforeSources(body: string, extra: string): string {
  const addition = extra.trim();
  if (!addition) return body;

  const lines = body.split("\n");
  const at = lines.findIndex(isSourcesHeading);
  if (at === -1) return `${body.trimEnd()}\n\n${addition}\n`;

  const head = lines.slice(0, at).join("\n").trimEnd();
  const tail = lines.slice(at).join("\n").trimEnd();
  return `${head}\n\n${addition}\n\n${tail}\n`;
}
