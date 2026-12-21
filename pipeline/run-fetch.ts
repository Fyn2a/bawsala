// Must stay first: client.ts reads DATABASE_URL when it is imported.
import "../src/db/load-env";

import type { PipelineRunType } from "../src/lib/types";
import {
  describeError,
  parseCliOptions,
  planRuns,
  runLogged,
  USAGE,
  type RunOutcome,
  type RunPlan,
} from "./orchestrator";
import { createRunLog, fetchAndStore, fetchOnly } from "./run-steps";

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
    reportOutcome(plan.runType, await fetchOnly(plan, days), true);
  }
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
