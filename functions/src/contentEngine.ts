import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore } from "firebase-admin/firestore";
import { runBlogMachine, saveBlogDraft } from "./blogMachine.js";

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

    // 3. Generate the draft through the shared blog machine.
    const draft = await runBlogMachine({
      topic: targetKeyword,
      targetKeyword,
      provider: "content-engine",
      contextNote: `Search Console opportunity: position ${Math.round(targetKeywordRow.position ?? 0)}, ${targetKeywordRow.impressions ?? 0} monthly impressions over the last 30 days.`,
    });

    const draftId = await saveBlogDraft(draft, {
      gscPositionAtDraft: Math.round(targetKeywordRow.position || 0),
      gscImpressionsAtDraft: targetKeywordRow.impressions || 0,
    });

    console.log(
      `Draft ${draftId} saved for "${targetKeyword}" — ${draft.qualityIssues.length} quality issue(s), awaiting human review in /admin/blog.`
    );
  } catch (error: any) {
    console.error("scheduledContentEngine error:", error);
  }
});

