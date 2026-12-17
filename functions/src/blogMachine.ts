/**
 * THE blog machine — the single generation path for every blog draft.
 *
 * Before this module there were four generators, each with its own prompt,
 * parser, image handling and save payload:
 *   1. `scheduledContentEngine` (GSC keyword opportunity, Wed 04:00)
 *   2. the admin "Generate Draft with Gemini" button (topic input)
 *   3. `scheduledDataJournalism` (monthly SBA dataset report)
 *   4. the editor copilot (revises an existing article — uses the same rules)
 *
 * The first three now differ only in where their topic and verified facts come
 * from. Everything else — prompt contract, metadata schema, title budget
 * enforcement, bilingual generation, length extension, internal-link repair,
 * quality audit, stock-image de-duplication and the Firestore save shape —
 * lives here once, so a rule fixed here is fixed on every surface.
 */

import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { Type } from "@google/genai";
import { generateContentWithAi } from "./ai.js";
import { buildResearchBrief, formatResearchBrief, type ResearchBrief } from "./webSearch.js";
import {
  fetchStockPhoto,
  imageKey,
  loadUsedImageKeys,
  recordUsedImage,
  type StockPhoto,
} from "./images.js";
import {
  auditArticle,
  countWords,
  isSourcesHeading,
  titleLengthIssues,
  TITLE_MAX_LENGTH,
  TITLE_MIN_LENGTH,
  TITLE_TARGET,
  WORD_MAX,
  WORD_MIN,
} from "./contentQuality.js";
import {
  buildInternalLinkAllowlist,
  renderInternalLinkPrompt,
  repairInternalLinks,
  type InternalLinkOption,
  type LinkablePost,
} from "./internalLinks.js";
import { buildBlogGenerationPrompt, DEFAULT_COVER_IMAGE } from "./blogContract.js";
import { extractBlockNames, repairBlogBlocks } from "./blogBlocks.js";
import { BLOG_CATEGORIES, normalizeCategory } from "./blogCategories.js";

export const BLOG_ARTICLE_MAX_OUTPUT_TOKENS = 24576;

const FALLBACK_COVER = {
  url: DEFAULT_COVER_IMAGE,
  credit: "Guia Negocios",
} as const;

export interface BlogMachineInput {
  /** Topic the article is about; also the default target keyword. */
  topic: string;
  /** Primary keyword stored on the draft; defaults to `topic`. */
  targetKeyword?: string;
  /** Optional custom keywords. First item wins as target keyword if given. */
  keywords?: string[];
  primaryLang?: "es" | "en";
  /** Extra sentence shown with the topic (e.g. GSC position/impressions). */
  contextNote?: string;
  /** Label for verifiedData (e.g. "SBA Open Data CKAN API dataset metadata"). */
  verifiedDataLabel?: string;
  /** Real facts the model may cite; serialized into the prompt. */
  verifiedData?: unknown;
  /** Official URLs from verifiedData that the article should link. */
  verifiedSourceUrls?: string[];
  /** Job-specific hard rules appended after the shared contract. */
  extraRules?: string;
  /** Set false only when live research must not run. Default true. */
  research?: boolean;
  /** Recorded in usedImages as the generating surface. */
  provider?: string;
}

export interface BlogDraft {
  titleEs: string;
  titleEn: string;
  slugEs: string;
  slugEn: string;
  metaDescEs: string;
  metaDescEn: string;
  keywords: string[];
  /** Category key from BLOG_CATEGORIES, or '' when the model returned none. */
  category: string;
  imageSearch: string;
  contentEs: string;
  contentEn: string;
  featuredImage: string;
  imageCredit: string;
  targetKeyword: string;
  wordCountEs: number;
  wordCountEn: number;
  qualityIssues: string[];
  removedInternalLinks: string[];
  blockTypes: string[];
  autoRepairs: string[];
  researchSources: { title: string; url: string; host: string }[];
  researchQueries: string[];
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Put extra sections immediately BEFORE the official-sources block. */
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

function headingsOf(markdown: string): string {
  return [...markdown.matchAll(/^##\s+(.+)$/gm)].map((m) => `- ${m[1]}`).join("\n");
}

/** Replace IMG_SLOT_N with a real photo, or drop the token if no photo exists. */
function fillImageSlots(markdown: string, photos: Array<StockPhoto | null>): string {
  let body = markdown;
  photos.forEach((photo, index) => {
    const pattern = new RegExp(`!\\[([^\\]]*)\\]\\(IMG_SLOT_${index + 1}\\)`, "g");
    body = body.replace(pattern, (_match, alt: string) =>
      photo ? `![${alt || photo.alt}](${photo.url})` : "",
    );
  });
  return body.replace(/\n{3,}/g, "\n\n");
}

async function getAdminSetting(key: string): Promise<string | undefined> {
  try {
    const snap = await getFirestore().collection("settings").doc("admin").get();
    const value = snap.exists ? snap.data()?.[key] : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

interface BlogContext {
  allowlist: InternalLinkOption[];
  recentBlockTypes: string[];
}

const RECENT_DRAFTS_FOR_BLOCK_MEMORY = 4;

function createdAtMillis(data: Record<string, unknown>): number {
  const value = data.createdAt;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (value && typeof value === "object" && "toMillis" in value) {
    const toMillis = (value as { toMillis?: unknown }).toMillis;
    if (typeof toMillis === "function") return Number(toMillis.call(value));
  }
  return 0;
}

/**
 * Published posts for the internal-link allowlist + the block types used by the
 * most recent drafts, so the next draft is told not to repeat them.
 */
async function loadBlogContext(): Promise<BlogContext> {
  try {
    const snap = await getFirestore().collection("blogs").limit(200).get();
    const posts: LinkablePost[] = [];
    const entries: Array<{ millis: number; data: Record<string, unknown> }> = [];
    for (const doc of snap.docs) {
      const data = (doc.data() ?? {}) as Record<string, unknown>;
      entries.push({ millis: createdAtMillis(data), data });
      if (data.status !== "Published") continue;
      const post: LinkablePost = {};
      if (typeof data.slugEs === "string") post.slugEs = data.slugEs;
      if (typeof data.slugEn === "string") post.slugEn = data.slugEn;
      if (typeof data.titleEs === "string") post.titleEs = data.titleEs;
      if (typeof data.titleEn === "string") post.titleEn = data.titleEn;
      posts.push(post);
    }

    const recent = [...entries]
      .sort((a, b) => b.millis - a.millis)
      .slice(0, RECENT_DRAFTS_FOR_BLOCK_MEMORY);
    const recentNames = new Set<string>();
    for (const entry of recent) {
      const stored = entry.data.blockTypes;
      if (Array.isArray(stored)) {
        for (const name of stored) {
          if (typeof name === "string" && name) recentNames.add(name);
        }
        continue;
      }
      for (const key of ["contentEs", "contentEn"]) {
        const markdown = entry.data[key];
        if (typeof markdown !== "string") continue;
        for (const name of extractBlockNames(markdown)) recentNames.add(name);
      }
    }

    return {
      allowlist: buildInternalLinkAllowlist(posts),
      recentBlockTypes: [...recentNames],
    };
  } catch (err) {
    console.warn("[blogMachine] could not load blog context (link allowlist / block memory):", err);
    return { allowlist: buildInternalLinkAllowlist([]), recentBlockTypes: [] };
  }
}

/**
 * Run the complete draft pipeline and return the draft WITHOUT saving it.
 * Callers add their own metadata via `saveBlogDraft(draft, extra)`.
 */
export async function runBlogMachine(input: BlogMachineInput): Promise<BlogDraft> {
  const topic = input.topic.trim();
  if (!topic) throw new Error("blogMachine: topic is required.");
  const customKeywords = (input.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  const targetKeyword = (input.targetKeyword ?? customKeywords[0] ?? topic).trim();
  const provider = input.provider ?? "blog-machine";
  const primaryLang = input.primaryLang === "en" ? "en" : "es";

  // 1. Real internal-link allowlist + recent block types to avoid.
  const { allowlist, recentBlockTypes } = await loadBlogContext();
  const internalLinkPrompt = renderInternalLinkPrompt(allowlist);

  // 2. Live research grounding (the model's own recall is the fabrication risk).
  const research: ResearchBrief = input.research === false
    ? { queries: [], sources: [], searchConfigured: false }
    : await buildResearchBrief([targetKeyword], { perQuery: 5, maxSources: 8 });
  const researchSection = formatResearchBrief(research);
  if (research.searchConfigured && research.sources.length === 0) {
    console.warn(`[blogMachine] web search configured but returned no sources for "${targetKeyword}"`);
  }

  const verifiedSourceUrls = (input.verifiedSourceUrls ?? []).map((u) => u.trim()).filter(Boolean);

  // 3. The one prompt contract.
  const sourcesRule = verifiedSourceUrls.length > 0
    ? `with 4-6 links — use the verified URLs in the VERIFIED DATA block first, and name the official authorities (IRS.gov, sos.tn.gov, sba.gov, tn.gov/revenue) only at their real domain root.`
    : research.sources.length > 0
      ? `with 4-6 links — use the URLs under LIVE RESEARCH SOURCES first, and name the official authorities (IRS.gov, sos.tn.gov, sba.gov, tn.gov/revenue) only at their real domain root.`
      : `with 4-6 verified links (IRS.gov, sos.tn.gov, sba.gov, tn.gov/revenue, dnb.com).`;

  const verifiedDataBlock = input.verifiedData !== undefined
    ? `VERIFIED DATA — the ONLY job-specific facts you may cite (${input.verifiedDataLabel ?? "verified source data"}):\n${JSON.stringify(input.verifiedData, null, 2)}${verifiedSourceUrls.length ? `\nVerified URLs you may link:\n${verifiedSourceUrls.map((u) => `- ${u}`).join("\n")}` : ""}`
    : undefined;

  const systemPrompt = buildBlogGenerationPrompt({
    sourcesRule,
    researchSection,
    internalLinkPrompt,
    avoidBlockNames: recentBlockTypes,
    ...(verifiedDataBlock ? { verifiedDataBlock } : {}),
    ...(input.extraRules ? { extraRules: input.extraRules } : {}),
  });

  const topicLine = `Topic: "${topic}". Target keyword: "${targetKeyword}". Primary focus: ${primaryLang === "es" ? "Spanish (with full English counterpart)" : "English (with full Spanish counterpart)"}.`;
  const contextNote = input.contextNote ? `\n${input.contextNote}` : "";

  // 4. Metadata — one small structured call so articles can be plain markdown.
  const metaText = await generateContentWithAi(
    `${topicLine}${contextNote}

Return ONLY this metadata as JSON. Write nothing else — no prose, no markdown fences.
Fields: titleEs and titleEn must EACH be ${TITLE_TARGET} characters (hard limits ${TITLE_MIN_LENGTH}-${TITLE_MAX_LENGTH}; the site appends a 16-character brand suffix, and rendered titles over 70 characters are flagged). metaDescEs and metaDescEn must each be 150-160 characters. keywords: 4 items. category: exactly one of ${BLOG_CATEGORIES.join(", ")}. imageSearch: a 2-4 word English photo search term.`,
    {
      systemInstruction: systemPrompt,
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
          category: { type: Type.STRING },
          imageSearch: { type: Type.STRING },
        },
        required: ["titleEs", "titleEn", "slugEs", "slugEn", "metaDescEs", "metaDescEn", "keywords", "category", "imageSearch"],
        propertyOrdering: ["titleEs", "titleEn", "slugEs", "slugEn", "metaDescEs", "metaDescEn", "keywords", "category", "imageSearch"],
      },
    },
  );

  let meta: Record<string, unknown>;
  try {
    meta = JSON.parse(metaText) as Record<string, unknown>;
  } catch {
    throw new Error(`blogMachine: metadata response for "${topic}" was not JSON (${metaText.length} chars).`);
  }

  // 5. Title budget: validate, one targeted rewrite, then refuse to save.
  let titles = {
    titleEs: asText(meta.titleEs) || topic,
    titleEn: asText(meta.titleEn) || topic,
  };
  const initialTitleIssues = titleLengthIssues(titles.titleEs, titles.titleEn);
  if (initialTitleIssues.length > 0) {
    console.warn(`[blogMachine] titles out of budget (${initialTitleIssues.join("; ")}), rewriting.`);
    const rewrittenText = await generateContentWithAi(
      `Rewrite these two blog-post titles for the topic "${topic}" so each is ${TITLE_TARGET} characters (hard limits ${TITLE_MIN_LENGTH}-${TITLE_MAX_LENGTH}).
Keep the topic keyword first; natural native wording in each language; no emojis, no quotation marks, no brand suffix.
Spanish title: "${titles.titleEs}" (${titles.titleEs.length} chars)
English title: "${titles.titleEn}" (${titles.titleEn.length} chars)
Return ONLY JSON: {"titleEs": "...", "titleEn": "..."}`,
      {
        responseMimeType: "application/json",
        temperature: 0.2,
        maxOutputTokens: 512,
        responseSchema: {
          type: Type.OBJECT,
          properties: { titleEs: { type: Type.STRING }, titleEn: { type: Type.STRING } },
          required: ["titleEs", "titleEn"],
          propertyOrdering: ["titleEs", "titleEn"],
        },
      },
    );
    try {
      const rewritten = JSON.parse(rewrittenText) as Record<string, unknown>;
      titles = {
        titleEs: asText(rewritten.titleEs) || titles.titleEs,
        titleEn: asText(rewritten.titleEn) || titles.titleEn,
      };
    } catch {
      throw new Error(`blogMachine: title rewrite for "${topic}" was not JSON.`);
    }
    const remaining = titleLengthIssues(titles.titleEs, titles.titleEn);
    if (remaining.length > 0) {
      throw new Error(`blogMachine: refusing to save "${topic}" — out-of-budget title (${remaining.join("; ")})`);
    }
  }

  // 6. Two language versions, one call each with a full output budget.
  const writeArticle = async (lang: "es" | "en", outline: string): Promise<string> => {
    const languageSpec = lang === "es"
      ? `Write the SPANISH version. Address the reader as "usted". Use the H2 section "## Fuentes Oficiales y Recursos Consultados" for sources. Image alt text must be in Spanish.`
      : `Write the ENGLISH version. Native English, not a translation. Match the Spanish version's section structure. Use the H2 section "## Official Sources & Authoritative References" for sources. Image alt text must be in English.`;
    const outlineSpec = outline
      ? `\nThe Spanish version uses these sections. Cover the same ground in the same order:\n${outline}\n`
      : "";

    return generateContentWithAi(
      `${topicLine}${contextNote}${outlineSpec}
${languageSpec}

Return ONLY the finished markdown article. No preamble, no explanation, no code fences — the entire response is the article body.`,
      {
        systemInstruction: systemPrompt,
        temperature: 0.25,
        maxOutputTokens: BLOG_ARTICLE_MAX_OUTPUT_TOKENS,
      },
    );
  };

  const extendIfShort = async (markdown: string, lang: "es" | "en"): Promise<string> => {
    if (countWords(markdown) >= WORD_MIN) return markdown;

    console.warn(`[blogMachine] ${lang} version is ${countWords(markdown)} words, extending.`);
    const extra = await generateContentWithAi(
      `${topicLine}${contextNote}

The following ${lang === "es" ? "Spanish" : "English"} article was written but is too short. Add depth with NEW H2 sections carrying new material — more specifics, more worked examples, more filing detail. Do NOT repeat or rewrite what already exists, and do not add an introduction or a conclusion.

Hard rules:
- Output ONLY the new markdown sections (starting with an H2). No preamble, no closing line.
- Do NOT write external URLs. Do not invent links of any kind.
- Do NOT draw ASCII diagrams with box characters, do NOT write HTML, and do NOT use code fences. Carry the detail in prose, a markdown table, or a bold-lead list instead.
- Do not add a sources/references section — the article already has one.

CURRENT ARTICLE:
${markdown}`,
      {
        systemInstruction: systemPrompt,
        temperature: 0.25,
        maxOutputTokens: BLOG_ARTICLE_MAX_OUTPUT_TOKENS,
      },
    );
    return insertBeforeSources(markdown, extra);
  };

  let contentEs = (await writeArticle("es", "")).trim();
  let contentEn = (await writeArticle("en", headingsOf(contentEs))).trim();
  contentEs = await extendIfShort(contentEs, "es");
  contentEn = await extendIfShort(contentEn, "en");

  if (!contentEs || !contentEn) {
    throw new Error(`blogMachine: a language version came back empty for "${topic}".`);
  }

  // 7. Repair malformed visual blocks / ASCII fences, repair invented internal
  // links, then measure with the one quality gate.
  const esRepair = repairBlogBlocks(contentEs);
  const enRepair = repairBlogBlocks(contentEn);
  contentEs = esRepair.markdown;
  contentEn = enRepair.markdown;
  const autoRepairs = [
    ...esRepair.repairs.map((repair) => `es ${repair}`),
    ...enRepair.repairs.map((repair) => `en ${repair}`),
  ];

  const esLinks = repairInternalLinks(contentEs, allowlist);
  const enLinks = repairInternalLinks(contentEn, allowlist);
  const removedInternalLinks = [...esLinks.unwrapped, ...enLinks.unwrapped];
  contentEs = esLinks.markdown;
  contentEn = enLinks.markdown;

  const allowlistPaths = allowlist.map((option) => option.url);
  const esAudit = auditArticle(contentEs, { allowedInternalPaths: allowlistPaths, expectImageSlots: true, expectBlocks: true });
  const enAudit = auditArticle(contentEn, { allowedInternalPaths: allowlistPaths, expectImageSlots: true, expectBlocks: true });
  const qualityIssues = [
    ...esAudit.violations.map((violation) => `es ${violation}`),
    ...enAudit.violations.map((violation) => `en ${violation}`),
  ];
  const blockTypes: string[] = [];
  for (const name of [...extractBlockNames(contentEs), ...extractBlockNames(contentEn)]) {
    if (!blockTypes.includes(name)) blockTypes.push(name);
  }

  // 8. Unique stock images: cover + two body photos, reserved sequentially so
  // slot 2 cannot repeat slot 1 or any published photo.
  const pexelsKey = await getAdminSetting("pexelsKey");
  const unsplashKey = await getAdminSetting("unsplashKey");
  const imageSearch = asText(meta.imageSearch) || targetKeyword;
  const usedImages = await loadUsedImageKeys();
  const excluded = new Set<string>(usedImages);

  const takeImage = async (term: string): Promise<StockPhoto | null> => {
    const photo = await fetchStockPhoto(term, { pexelsKey, unsplashKey, exclude: excluded });
    if (photo) excluded.add(imageKey(photo.url));
    return photo;
  };

  const cover = await takeImage(imageSearch);
  if (cover) await recordUsedImage(cover, targetKeyword, provider);

  const bodyPhotos = [
    await takeImage(`${imageSearch} paperwork`),
    await takeImage(`${imageSearch} workplace`),
  ];
  for (let index = 0; index < bodyPhotos.length; index += 1) {
    const photo = bodyPhotos[index];
    if (!photo) {
      // fillImageSlots removes the token when no photo exists, so record the
      // missing image instead of saving a draft that silently lost a slot.
      qualityIssues.push(`body image ${index + 1}: no stock photo available, image slot removed`);
      continue;
    }
    await recordUsedImage(photo, targetKeyword, provider);
  }

  contentEs = fillImageSlots(contentEs, bodyPhotos);
  contentEn = fillImageSlots(contentEn, bodyPhotos);

  const keywordList = Array.isArray(meta.keywords)
    ? (meta.keywords as unknown[]).map(asText).filter(Boolean)
    : [];

  return {
    titleEs: titles.titleEs,
    titleEn: titles.titleEn,
    slugEs: asText(meta.slugEs) || slugify(titles.titleEs || targetKeyword),
    slugEn: asText(meta.slugEn) || slugify(titles.titleEn || targetKeyword),
    metaDescEs: asText(meta.metaDescEs),
    metaDescEn: asText(meta.metaDescEn),
    keywords: keywordList.length > 0 ? keywordList : (customKeywords.length > 0 ? customKeywords : [targetKeyword]),
    category: normalizeCategory(meta.category),
    imageSearch,
    contentEs,
    contentEn,
    featuredImage: cover?.url ?? FALLBACK_COVER.url,
    imageCredit: cover?.credit ?? FALLBACK_COVER.credit,
    targetKeyword,
    wordCountEs: esAudit.words,
    wordCountEn: enAudit.words,
    qualityIssues,
    removedInternalLinks,
    blockTypes,
    autoRepairs,
    researchSources: research.sources.map((s) => ({ title: s.title, url: s.url, host: s.host })),
    researchQueries: research.queries,
  };
}

/**
 * Save a draft with the ONE canonical field shape. Callers add their own
 * surface-specific fields via `extra`.
 */
export async function saveBlogDraft(
  draft: BlogDraft,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const db = getFirestore();
  const ref = await db.collection("blogs").add({
    titleEs: draft.titleEs,
    titleEn: draft.titleEn,
    slugEs: draft.slugEs,
    slugEn: draft.slugEn,
    contentEs: draft.contentEs,
    contentEn: draft.contentEn,
    // `metaDesc` is the English base field; /es/ pages read `metaDescEs`.
    metaDesc: draft.metaDescEn || draft.metaDescEs || "",
    metaDescEs: draft.metaDescEs || "",
    keywords: draft.keywords,
    category: draft.category,
    featuredImage: draft.featuredImage,
    imageCredit: draft.imageCredit,
    targetKeyword: draft.targetKeyword,
    researchSources: draft.researchSources,
    researchQueries: draft.researchQueries,
    wordCountEs: draft.wordCountEs,
    wordCountEn: draft.wordCountEn,
    qualityIssues: draft.qualityIssues,
    removedInternalLinks: draft.removedInternalLinks,
    blockTypes: draft.blockTypes,
    autoRepairs: draft.autoRepairs,
    author: "Guia Negocios Team",
    authorAvatar: "/images/team-avatar.webp",
    language: "es",
    status: "Draft",
    publishDate: new Date().toISOString().split("T")[0],
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    views: 0,
    ...extra,
  });
  return ref.id;
}
