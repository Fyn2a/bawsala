// Must stay first: client.ts reads DATABASE_URL when it is imported.
import "../src/db/load-env";

import { appendFileSync } from "node:fs";

import type { PipelineRunType } from "../src/lib/types";
import { DAILY_USAGE, parseDailyOptions, type DailyOptions } from "./ai/cli-options";
import { createGeminiClient } from "./ai/client";
import { describeError, planRuns, runDaily, type RunOutcome, type RunPlan } from "./orchestrator";
import { analyzeFeed, createRunLog, fetchAndStore, fetchOnly } from "./run-steps";
import {
  collectSecrets,
  formatConsoleOutcome,
  formatMask,
  formatPartialWarning,
  formatStepSummary,
  type DailySummary,
} from "./summary";

const IS_GITHUB_ACTIONS = process.env.GITHUB_ACTIONS === "true";

function reportOutcome(runType: PipelineRunType, outcome: RunOutcome, summary: DailySummary): void {
  const feed = { runType, outcome };
  summary.feeds.push(feed);
  console.log(`${formatConsoleOutcome(feed, summary.isDryRun)}\n`);
  const warning = IS_GITHUB_ACTIONS && formatPartialWarning(feed, collectSecrets(process.env));
  if (warning) {
    console.log(warning);
  }
  if (outcome.status === "failed") {
    process.exitCode = 1;
  }
}

/** A summary that cannot be written must not change the result of the run. */
function writeStepSummary(summary: DailySummary): void {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) {
    return;
  }
  try {
    appendFileSync(path, formatStepSummary(summary, collectSecrets(process.env)));
  } catch (error) {
    console.warn(`Could not write the step summary: ${describeError(error)}`);
  }
}

async function runDryWithoutAnalysis(
  plans: RunPlan[],
  days: number | undefined,
  summary: DailySummary,
): Promise<void> {
  for (const plan of plans) {
    console.log(`${plan.runType}:`);
    reportOutcome(plan.runType, await fetchOnly(plan, days), summary);
  }
}

async function runPlans(
  plans: RunPlan[],
  options: DailyOptions,
  summary: DailySummary,
): Promise<void> {
  const { days, editionDate, isDryRun } = options;
  // Created first, so that a missing key fails before a run is logged.
  const aiClient = createGeminiClient();
  summary.model = aiClient.model;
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
      report: (runType, outcome) => reportOutcome(runType, outcome, summary),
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
  if (IS_GITHUB_ACTIONS) {
    // The logs of a public repository are public, and errors can quote parts of DATABASE_URL.
    for (const secret of collectSecrets(process.env)) {
      console.log(formatMask(secret));
    }
  }
  const plans = planRuns(options.source);
  const missing = ["DATABASE_URL", "GEMINI_API_KEY"].filter((name) => !process.env[name]);
  const summary: DailySummary = {
    editionDate: options.editionDate,
    isDryRun: options.isDryRun,
    feeds: [],
  };
  try {
    if (options.isDryRun && missing.length > 0) {
      console.log(`Skipping the AI stage: ${missing.join(" and ")} not set.\n`);
      await runDryWithoutAnalysis(plans, options.days, summary);
    } else {
      await runPlans(plans, options, summary);
    }
  } catch (error) {
    summary.fatalError = describeError(error);
    throw error;
  } finally {
    writeStepSummary(summary);
  }
}

main().catch((error: unknown) => {
  console.error(`Pipeline failed: ${describeError(error)}`);
  process.exitCode = 1;
});
