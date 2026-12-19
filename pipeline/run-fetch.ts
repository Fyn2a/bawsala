// Must stay first: client.ts reads DATABASE_URL when it is imported.
import "../src/db/load-env";

import { eq } from "drizzle-orm";

import { pipelineRuns } from "../src/db/schema";
import type { KsaInstitutionSlug, PipelineRunType, PrimarySource } from "../src/lib/types";
import { fetchArxiv } from "./fetchers/arxiv";
import { fetchBiorxivFamily } from "./fetchers/biorxiv";
import { fetchOpenAlexKsaWorks, syncInstitutionOpenAlexIds } from "./fetchers/openalex";
import { fetchPubmed } from "./fetchers/pubmed";
import { upsertPapers } from "./loader";
import type { RawPaper, ReportIncomplete } from "./lib/types";
import {
  describeError,
  executeRun,
  parseCliOptions,
  planRuns,
  runLogged,
  USAGE,
  type RunLog,
  type RunOutcome,
  type RunPlan,
} from "./orchestrator";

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

function reportOutcome(runType: PipelineRunType, outcome: RunOutcome, isDryRun: boolean): void {
  const stored = isDryRun ? "dry run, nothing written" : `new ${outcome.newCount}`;
  console.log(`${runType}: ${outcome.status} (fetched ${outcome.fetchedCount}, ${stored})\n`);
  if (outcome.status === "failed") {
    process.exitCode = 1;
  }
}

async function runDry(plans: RunPlan[], days: number | undefined): Promise<void> {
  for (const plan of plans) {
    console.log(`${plan.runType}:`);
    const outcome = await executeRun(plan, {
      fetchSource: (source, onIncomplete) => fetchSource(source, days, onIncomplete),
    });
    reportOutcome(plan.runType, outcome, true);
  }
}

type Database = typeof import("../src/db/client").db;

function createRunLog(db: Database, runType: PipelineRunType): RunLog {
  return {
    async start() {
      const [run] = await db
        .insert(pipelineRuns)
        .values({ runType, status: "running" })
        .returning({ id: pipelineRuns.id });
      return run.id;
    },
    async finish(id, { status, fetchedCount, newCount, errors }) {
      await db
        .update(pipelineRuns)
        .set({
          status,
          finishedAt: new Date(),
          fetchedCount,
          newCount,
          errorSummary: Object.keys(errors).length > 0 ? errors : null,
        })
        .where(eq(pipelineRuns.id, id));
    },
  };
}

async function fetchAndStore(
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

async function runAndStore(plans: RunPlan[], days: number | undefined): Promise<void> {
  // Imported here because the client throws without DATABASE_URL, which a dry run does not need.
  const { closeDb, db } = await import("../src/db/client");
  try {
    for (const plan of plans) {
      console.log(`${plan.runType}:`);
      const outcome = await runLogged(createRunLog(db, plan.runType), () => fetchAndStore(db, plan, days));
      reportOutcome(plan.runType, outcome, false);
    }
  } finally {
    await closeDb();
  }
}

async function main(): Promise<void> {
  const { source, days, isDryRun, isHelp } = parseCliOptions(process.argv.slice(2));
  if (isHelp) {
    console.log(USAGE);
    return;
  }
  const plans = planRuns(source);
  await (isDryRun ? runDry(plans, days) : runAndStore(plans, days));
}

main().catch((error: unknown) => {
  console.error(`Pipeline failed: ${describeError(error)}`);
  process.exitCode = 1;
});
