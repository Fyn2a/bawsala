// Must stay first: client.ts reads DATABASE_URL when it is imported.
import "../src/db/load-env";

import { ANALYZE_USAGE, parseAnalyzeOptions } from "./ai/cli-options";
import { createGeminiClient } from "./ai/client";
import { describeError, planRuns, runLogged } from "./orchestrator";
import { analyzeFeed, createRunLog } from "./run-steps";

async function main(): Promise<void> {
  const { feed, isHelp, ...options } = parseAnalyzeOptions(process.argv.slice(2));
  if (isHelp) {
    console.log(ANALYZE_USAGE);
    return;
  }
  // Created first, so that a missing key fails before a run is logged.
  const aiClient = createGeminiClient();
  const { closeDb, db } = await import("../src/db/client");
  try {
    // planRuns puts the radar first, which lets a paper in both feeds compete for the edition.
    for (const { runType } of planRuns(feed)) {
      console.log(`${runType} (${aiClient.model}):`);
      const work = () => analyzeFeed(runType, { ...options, db, aiClient });
      const outcome = await (options.isDryRun ? work() : runLogged(createRunLog(db, runType), work));
      console.log(`${runType}: ${outcome.status}${options.isDryRun ? " (dry run, nothing written)" : ""}\n`);
      if (outcome.status === "failed") {
        process.exitCode = 1;
      }
    }
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error(`Analysis failed: ${describeError(error)}`);
  process.exitCode = 1;
});
