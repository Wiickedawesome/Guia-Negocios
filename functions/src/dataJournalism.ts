import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore } from "firebase-admin/firestore";
import { runBlogMachine, saveBlogDraft } from "./blogMachine.js";

const TARGET_KEYWORD = "sba loan data for latino entrepreneurs";

export const scheduledDataJournalism = onSchedule({
  schedule: "0 9 1 * *", // 1st of every month at 9:00 AM
  timeoutSeconds: 540,
  memory: "1GiB"
}, async (event) => {
  console.log("Starting SBA Data Journalism Engine...");
  try {
    // 1. Query SBA Open Data API (CKAN Action API)
    // We search for recent datasets related to 7a loans, disaster loans, or demographics
    const sbaApiUrl = "https://data.sba.gov/api/3/action/package_search?q=business+loans&rows=5";
    const response = await fetch(sbaApiUrl);
    
    if (!response.ok) {
      throw new Error(`SBA API failed with status ${response.status}`);
    }

    const data: any = await response.json();
    const datasets = data.result?.results || [];

    if (datasets.length === 0) {
      console.log("No SBA datasets found.");
      return;
    }

    const datasetUrls: string[] = datasets.map(
      (ds: any) => `https://data.sba.gov/dataset/${ds.name}`
    );

    // 2. Skip when the API returns exactly the datasets an existing draft
    // already covers, so a retry or an unchanged month cannot duplicate the
    // report.
    const db = getFirestore();
    const previousDrafts = await db
      .collection("blogs")
      .where("targetKeyword", "==", TARGET_KEYWORD)
      .get();
    const datasetSignature = [...datasetUrls].sort().join("\n");
    const alreadyDrafted = previousDrafts.docs.some((snapshot) => {
      const stored = snapshot.data()?.sourceDatasets;
      return (
        Array.isArray(stored) &&
        stored
          .filter((url): url is string => typeof url === "string")
          .sort()
          .join("\n") === datasetSignature
      );
    });
    if (alreadyDrafted) {
      console.log("SBA Open Data returned datasets already covered by an existing draft; skipping.");
      return;
    }

    // 3. Build the verified metadata block and generate through the shared blog machine.
    const dataContext = datasets.map((ds: any) => ({
      title: ds.title,
      notes: ds.notes,
      organization: ds.organization?.title,
      updateFrequency: ds.update_frequency,
      // Real, verifiable fields. The article may ONLY cite what appears here.
      datasetUrl: `https://data.sba.gov/dataset/${ds.name}`,
      resourceCount: ds.num_resources,
      lastUpdated: ds.metadata_modified,
      license: ds.license_title,
    }));
    const draft = await runBlogMachine({
      topic: "SBA Open Data: small business loan datasets entrepreneurs can research",
      targetKeyword: TARGET_KEYWORD,
      keywords: ["SBA loans", "SBA Open Data", "small business loans", "datos SBA"],
      verifiedDataLabel: "SBA Open Data CKAN API dataset metadata (fetched live)",
      verifiedData: dataContext,
      verifiedSourceUrls: datasetUrls,
      extraRules: `The VERIFIED DATA block is dataset METADATA from the SBA Open Data API, not loan records.
- A number may appear ONLY if it appears verbatim in the verified data or the research brief. Otherwise write no number and explain what the dataset CONTAINS and how to query it.
- NEVER invent loan approval rates, dollar totals, percentages, borrower counts or "recent studies".
- Link each dataset URL in the VERIFIED DATA block in markdown so readers can verify the datasets themselves.`,
      provider: "data-journalism",
      // ADR 004: dataset-metadata reporting deliberately does NOT take web
      // snippets; its contract is "metadata only, derive no statistic".
      research: false,
    });

    // 4. Save as Draft for human review (never auto-publish).
    const id = await saveBlogDraft(draft, { sourceDatasets: datasetUrls });

    console.log(
      `Draft ${id} saved for SBA Data Report: "${draft.titleEs}" — ${draft.qualityIssues.length} quality issue(s).`
    );

  } catch (error: any) {
    console.error("scheduledDataJournalism error:", error);
  }
});
