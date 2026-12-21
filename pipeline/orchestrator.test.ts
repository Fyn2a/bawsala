import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makePaper } from "./lib/test-helpers";
import {
  combineOutcomes,
  describeError,
  executeRun,
  parseCliOptions,
  planRuns,
  runDaily,
  runLogged,
  type RunOutcome,
} from "./orchestrator";

const log = () => {};

describe("parseCliOptions", () => {
  it("applies defaults and reads every flag", () => {
    assert.deepEqual(parseCliOptions([]), { source: "all", days: undefined, isDryRun: false, isHelp: false });
    assert.deepEqual(parseCliOptions(["--source=arxiv", "--days=7", "--dry-run"]), {
      source: "arxiv",
      days: 7,
      isDryRun: true,
      isHelp: false,
    });
  });

  it("rejects bad input instead of guessing", () => {
    for (const args of [["--source=nope"], ["--days=0"], ["--days=1.5"], ["--days=abc"], ["--days="], ["--dryrun"]]) {
      assert.throws(() => parseCliOptions(args), Error, args[0]);
    }
  });
});

describe("planRuns", () => {
  it("groups sources by run type", () => {
    assert.deepEqual(planRuns("all").map(({ runType }) => runType), ["daily_radar", "ksa_tracker"]);
    assert.deepEqual(planRuns("radar")[0].sources, ["biorxiv", "medrxiv", "pubmed", "arxiv"]);
    assert.deepEqual(planRuns("ksa"), [{ runType: "ksa_tracker", sources: ["openalex"] }]);
    assert.deepEqual(planRuns("pubmed"), [{ runType: "daily_radar", sources: ["pubmed"] }]);
    assert.deepEqual(planRuns("openalex"), [{ runType: "ksa_tracker", sources: ["openalex"] }]);
  });
});

describe("executeRun", () => {
  const radar = { runType: "daily_radar", sources: ["pubmed", "arxiv"] } as const;

  it("counts records before filtering and loads only what passed", async () => {
    const loaded: number[] = [];
    const outcome = await executeRun(radar, {
      log,
      fetchSource: async (source) => [
        makePaper({ primarySource: source, sourceId: "1" }),
        makePaper({ primarySource: source, sourceId: "2", abstract: null }),
      ],
      load: async (papers) => {
        loaded.push(papers.length);
        return { newCount: papers.length, mergedCount: 0 };
      },
    });
    assert.deepEqual(outcome, { status: "success", fetchedCount: 4, newCount: 2, errors: {} });
    assert.deepEqual(loaded, [1, 1]);
  });

  it("does not filter KSA Tracker records", async () => {
    let loaded = 0;
    await executeRun(
      { runType: "ksa_tracker", sources: ["openalex"] },
      {
        log,
        fetchSource: async () => [makePaper({ abstract: null, title: "Editorial" })],
        load: async (papers) => {
          loaded = papers.length;
          return { newCount: 1, mergedCount: 0 };
        },
      },
    );
    assert.equal(loaded, 1);
  });

  it("is partial when one source fails and failed when all do", async () => {
    const partial = await executeRun(radar, {
      log,
      fetchSource: async (source) => {
        if (source === "arxiv") {
          throw new Error("HTTP 503");
        }
        return [];
      },
    });
    assert.equal(partial.status, "partial");
    assert.deepEqual(partial.errors, { arxiv: "HTTP 503" });

    const failed = await executeRun(radar, {
      log,
      fetchSource: async () => {
        throw new Error("offline");
      },
    });
    assert.equal(failed.status, "failed");
    assert.deepEqual(Object.keys(failed.errors), ["pubmed", "arxiv"]);
  });

  it("records a loading failure and still runs the next source", async () => {
    const outcome = await executeRun(radar, {
      log,
      fetchSource: async (source) => [makePaper({ primarySource: source })],
      load: async (papers) => {
        if (papers[0].primarySource === "pubmed") {
          throw new Error("constraint violated");
        }
        return { newCount: 1, mergedCount: 0 };
      },
    });
    assert.deepEqual([outcome.status, outcome.newCount], ["partial", 1]);
  });

  it("is partial, but keeps the papers, when a source reports an incomplete fetch", async () => {
    const outcome = await executeRun(
      { runType: "daily_radar", sources: ["biorxiv"] },
      {
        log,
        fetchSource: async (_source, onIncomplete) => {
          onIncomplete("read 60 of 900 records");
          return [makePaper()];
        },
        load: async () => ({ newCount: 1, mergedCount: 0 }),
      },
    );
    assert.deepEqual(outcome, {
      status: "partial",
      fetchedCount: 1,
      newCount: 1,
      errors: { biorxiv: "read 60 of 900 records" },
    });
  });

  it("is partial when only an earlier step failed", async () => {
    const outcome = await executeRun(radar, { log, fetchSource: async () => [] }, { openalex_institutions: "HTTP 500" });
    assert.equal(outcome.status, "partial");
  });
});

describe("combineOutcomes", () => {
  const outcome = (status: RunOutcome["status"], analyzedCount = 0): RunOutcome => ({
    status,
    fetchedCount: 0,
    newCount: 0,
    errors: {},
    analysis: { analyzedCount, selectedCount: 0, inputTokens: 0, outputTokens: 0 },
  });

  it("keeps the fetch counts, the analysis counts and the errors of both", () => {
    const analysis = { analyzedCount: 5, selectedCount: 2, inputTokens: 100, outputTokens: 10 };
    assert.deepEqual(
      combineOutcomes(
        { status: "partial", fetchedCount: 9, newCount: 4, errors: { arxiv: "HTTP 503" } },
        { status: "partial", fetchedCount: 0, newCount: 0, errors: { "paper-1": "timeout" }, analysis },
      ),
      {
        status: "partial",
        fetchedCount: 9,
        newCount: 4,
        errors: { arxiv: "HTTP 503", "paper-1": "timeout" },
        analysis,
      },
    );
  });

  it("is failed only when nothing was achieved", () => {
    assert.equal(combineOutcomes(outcome("success"), outcome("success")).status, "success");
    assert.equal(combineOutcomes(outcome("success"), outcome("failed")).status, "partial");
    assert.equal(combineOutcomes(outcome("failed"), outcome("success", 3)).status, "partial");
    assert.equal(combineOutcomes(outcome("failed"), outcome("success", 0)).status, "failed");
    assert.equal(combineOutcomes(outcome("failed"), outcome("failed")).status, "failed");
  });
});

describe("runDaily", () => {
  const plans = planRuns("all");
  const done: RunOutcome = { status: "success", fetchedCount: 5, newCount: 2, errors: {} };
  const analysis = { analyzedCount: 1, selectedCount: 1, inputTokens: 10, outputTokens: 1 };

  function createSteps() {
    const events: string[] = [];
    const finished: Record<string, RunOutcome> = {};
    return {
      events,
      finished,
      steps: {
        fetch: async ({ runType }: { runType: string }) => {
          events.push(`fetch ${runType}`);
          return done;
        },
        analyze: async (runType: string) => {
          events.push(`analyze ${runType}`);
          return { ...done, fetchedCount: 0, newCount: 0, analysis };
        },
        createLog: (runType: string) => ({
          start: async () => runType,
          finish: async (id: string, outcome: RunOutcome) => {
            assert.equal(id in finished, false, `${id} finished twice`);
            finished[id] = outcome;
          },
        }),
        report: () => {},
      },
    };
  }

  it("fetches both feeds before it analyzes either, with one log row each", async () => {
    const { events, finished, steps } = createSteps();
    await runDaily(plans, steps);
    assert.deepEqual(events, [
      "fetch daily_radar",
      "fetch ksa_tracker",
      "analyze daily_radar",
      "analyze ksa_tracker",
    ]);
    assert.deepEqual(finished, {
      daily_radar: { ...done, analysis },
      ksa_tracker: { ...done, analysis },
    });
  });

  it("keeps the fetch counts and goes on when an analysis or a fetch crashes", async () => {
    const { finished, steps } = createSteps();
    await runDaily(plans, {
      ...steps,
      fetch: async (plan) => {
        if (plan.runType === "ksa_tracker") {
          throw new Error("offline");
        }
        return done;
      },
      analyze: async (runType) => {
        if (runType === "daily_radar") {
          throw new Error("query failed");
        }
        return { ...done, analysis };
      },
    });
    assert.deepEqual(
      [finished.daily_radar.status, finished.daily_radar.fetchedCount, finished.daily_radar.errors],
      ["partial", 5, { analysis: "query failed" }],
    );
    assert.deepEqual([finished.ksa_tracker.status, finished.ksa_tracker.errors], ["partial", { fetch: "offline" }]);
  });

  it("leaves no run open when logging fails", async () => {
    const { finished, steps } = createSteps();
    const createLog = (runType: string) => ({
      ...steps.createLog(runType),
      start: async () => {
        if (runType === "ksa_tracker") {
          throw new Error("connection lost");
        }
        return runType;
      },
    });
    await assert.rejects(runDaily(plans, { ...steps, createLog }), /connection lost/);
    assert.equal(finished.daily_radar.status, "failed");
  });
});

describe("runLogged", () => {
  const success: RunOutcome = { status: "success", fetchedCount: 3, newCount: 2, errors: {} };

  function createLog() {
    const finished: Array<[string, RunOutcome]> = [];
    return {
      finished,
      start: async () => "run-1",
      finish: async (id: string, outcome: RunOutcome) => void finished.push([id, outcome]),
    };
  }

  it("records the outcome", async () => {
    const runLog = createLog();
    assert.equal(await runLogged(runLog, async () => success), success);
    assert.deepEqual(runLog.finished, [["run-1", success]]);
  });

  it("marks a crashed run as failed and rethrows", async () => {
    const runLog = createLog();
    const crash = async () => {
      throw new Error("connection lost");
    };
    await assert.rejects(runLogged(runLog, crash), /connection lost/);
    assert.equal(runLog.finished[0][1].status, "failed");
    assert.deepEqual(runLog.finished[0][1].errors, { pipeline: "connection lost" });
  });

  it("still reports the original error when the log cannot be written", async () => {
    const finish = async () => {
      throw new Error("database down");
    };
    const crash = async () => {
      throw new Error("original");
    };
    await assert.rejects(runLogged({ start: async () => "run-1", finish }, crash), /original/);
  });
});

describe("describeError", () => {
  it("replaces Drizzle's query dump with the cause and limits the length", () => {
    const error = new Error("Failed query: insert into ... params: ...", { cause: new Error("duplicate key") });
    assert.equal(describeError(error), "duplicate key");
    assert.equal(describeError(new Error("x".repeat(2_000))).length, 500);
  });
});
