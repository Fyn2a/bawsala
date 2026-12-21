// Must stay first: client.ts reads DATABASE_URL when it is imported.
import "../src/db/load-env";

import type { PipelineRunType } from "../src/lib/types";
import { DAILY_USAGE, parseDailyOptions, type DailyOptions } from "./ai/cli-options";
import { createGeminiClient } from "./ai/client";
import { describeError, planRuns, runDaily, type RunOutcome, type RunPlan } from "./orchestrator";
import { analyzeFeed, createRunLog, fetchAndStore, fetchOnly } from "./run-steps";

function reportOutcome(runType: PipelineRunType, outcome: RunOutcome, isDryRun: boolean): void {
  const stored = isDryRun ? "dry run, nothing written" : `new ${outcome.newCount}`;
  const { analyzedCount = 0, selectedCount = 0 } = outcome.analysis ?? {};
  console.log(
    `${runType}: ${outcome.status} (fetched ${outcome.fetchedCount}, ${stored}, analyzed ${analyzedCount}, briefs ${selectedCount})\n`,
  );
  if (outcome.status === "failed") {
    process.exitCode = 1;
  }
}

async function runDryWithoutAnalysis(plans: RunPlan[], days: number | undefined): Promise<void> {
  for (const plan of plans) {
    console.log(`${plan.runType}:`);
    reportOutcome(plan.runType, await fetchOnly(plan, days), true);
  }
}

async function runPlans(plans: RunPlan[], options: DailyOptions): Promise<void> {
  const { days, editionDate, isDryRun } = options;
  // Created first, so that a missing key fails before a run is logged.
  const aiClient = createGeminiClient();
  const { closeDb, db } = await import("../src/db/client");
  try {
    await runDaily(plans, {
      fetch: (plan) => {
        console.log(`Fetching ${plan.runType}:`);
        return isDryRun ? fetchOnly(plan, days) : fetchAndStore(db, plan, days);
      },
      analyze: (runType) => {
        console.log(`\nAnalyzing ${runType} (${aiClient.model}):`);
        return analyzeFeed(runType, { db, aiClient, editionDate, isDryRun });
      },
      createLog: isDryRun ? undefined : (runType) => createRunLog(db, runType),
      report: (runType, outcome) => reportOutcome(runType, outcome, isDryRun),
    });
  } finally {
    await closeDb();
  }
}

async function main(): Promise<void> {
  const options = parseDailyOptions(process.argv.slice(2));
  if (options.isHelp) {
    console.log(DAILY_USAGE);
    return;
  }
  const plans = planRuns(options.source);
  const missing = ["DATABASE_URL", "GEMINI_API_KEY"].filter((name) => !process.env[name]);
  if (options.isDryRun && missing.length > 0) {
    console.log(`Skipping the AI stage: ${missing.join(" and ")} not set.\n`);
    await runDryWithoutAnalysis(plans, options.days);
    return;
  }
  await runPlans(plans, options);
}

main().catch((error: unknown) => {
  console.error(`Pipeline failed: ${describeError(error)}`);
  process.exitCode = 1;
});
