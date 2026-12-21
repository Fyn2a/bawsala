// Building blocks shared by the pipeline's command-line entry points.
// Nothing here may import src/db/client.ts, which throws when DATABASE_URL is missing.
import { eq } from "drizzle-orm";

import { pipelineRuns } from "../src/db/schema";
import type { KsaInstitutionSlug, PipelineRunType, PrimarySource } from "../src/lib/types";
import {
  runKsaAnalysis,
  runRadarAnalysis,
  toRunOutcome,
  type RadarAnalysisOptions,
} from "./ai/processor";
import { formatBrief, formatTotals } from "./ai/report";
import { fetchArxiv } from "./fetchers/arxiv";
import { fetchBiorxivFamily } from "./fetchers/biorxiv";
import { fetchOpenAlexKsaWorks, syncInstitutionOpenAlexIds } from "./fetchers/openalex";
import { fetchPubmed } from "./fetchers/pubmed";
import type { RawPaper, ReportIncomplete } from "./lib/types";
import { upsertPapers, type Database } from "./loader";
import { describeError, executeRun, type RunLog, type RunOutcome, type RunPlan } from "./orchestrator";

function fetchSource(
  source: PrimarySource,
  days: number | undefined,
  onIncomplete: ReportIncomplete,
  institutionIds?: ReadonlyMap<string, KsaInstitutionSlug>,
): Promise<RawPaper[]> {
  switch (source) {
    case "biorxiv":
    case "medrxiv":
      return fetchBiorxivFamily(source, { days, onIncomplete });
    case "pubmed":
      return fetchPubmed({ days });
    case "arxiv":
      return fetchArxiv({ days });
    case "openalex":
      return fetchOpenAlexKsaWorks({ days, institutionIds });
  }
}

/** Fetches and filters without a database. */
export function fetchOnly(plan: RunPlan, days: number | undefined): Promise<RunOutcome> {
  return executeRun(plan, {
    fetchSource: (source, onIncomplete) => fetchSource(source, days, onIncomplete),
  });
}

export async function fetchAndStore(
  db: Database,
  plan: RunPlan,
  days: number | undefined,
): Promise<RunOutcome> {
  const priorErrors: Record<string, string> = {};
  let institutionIds: Map<string, KsaInstitutionSlug> | undefined;
  if (plan.runType === "ksa_tracker") {
    try {
      institutionIds = await syncInstitutionOpenAlexIds(db);
    } catch (error) {
      // Works are matched by ROR ID as well, so fetching can continue without these IDs.
      priorErrors.openalex_institutions = describeError(error);
      console.warn(`[openalex_institutions] failed: ${priorErrors.openalex_institutions}`);
    }
  }
  return executeRun(
    plan,
    {
      fetchSource: (source, onIncomplete) => fetchSource(source, days, onIncomplete, institutionIds),
      load: (papers, feed) => upsertPapers(papers, { feed, db }),
    },
    priorErrors,
  );
}

/** Runs the AI stages for one feed and prints the totals. */
export async function analyzeFeed(
  runType: PipelineRunType,
  { isInspect = false, ...options }: RadarAnalysisOptions & { isInspect?: boolean },
): Promise<RunOutcome> {
  const result = await (runType === "daily_radar" ? runRadarAnalysis(options) : runKsaAnalysis(options));
  const log = options.log ?? console.log;
  if (isInspect) {
    for (const brief of result.briefs) {
      log(formatBrief(brief));
    }
  }
  log(`[analysis] ${formatTotals(result)}`);
  return toRunOutcome(result);
}

/** Writes one pipeline_runs row per run. */
export function createRunLog(db: Database, runType: PipelineRunType): RunLog {
  return {
    async start() {
      const [run] = await db
        .insert(pipelineRuns)
        .values({ runType, status: "running" })
        .returning({ id: pipelineRuns.id });
      return run.id;
    },
    async finish(id, { status, fetchedCount, newCount, errors, analysis }) {
      await db
        .update(pipelineRuns)
        .set({
          status,
          finishedAt: new Date(),
          fetchedCount,
          newCount,
          ...analysis,
          errorSummary: Object.keys(errors).length > 0 ? errors : null,
        })
        .where(eq(pipelineRuns.id, id));
    },
  };
}
