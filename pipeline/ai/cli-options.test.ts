import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseAnalyzeOptions, parseDailyOptions } from "./cli-options";

const NOW = new Date("2026-12-19T23:30:00Z");

describe("parseAnalyzeOptions", () => {
  it("applies defaults and reads every flag", () => {
    assert.deepEqual(parseAnalyzeOptions([], NOW), {
      feed: "all",
      editionDate: "2026-12-19",
      limit: undefined,
      isDryRun: false,
      isInspect: false,
      isHelp: false,
    });
    assert.deepEqual(
      parseAnalyzeOptions(["--feed=ksa", "--edition=2026-12-01", "--limit=20", "--dry-run", "--inspect"], NOW),
      { feed: "ksa", editionDate: "2026-12-01", limit: 20, isDryRun: true, isInspect: true, isHelp: false },
    );
  });

  it("rejects bad input instead of guessing", () => {
    for (const arg of ["--feed=pubmed", "--edition=2026-02-30", "--edition=today", "--edition=", "--limit=0", "--limit=121", "--limit=", "--days=2"]) {
      assert.throws(() => parseAnalyzeOptions([arg], NOW), Error, arg);
    }
  });
});

describe("parseDailyOptions", () => {
  it("applies defaults and reads every flag", () => {
    assert.deepEqual(parseDailyOptions([], NOW), {
      source: "all",
      days: undefined,
      editionDate: "2026-12-19",
      isDryRun: false,
      isHelp: false,
    });
    assert.deepEqual(parseDailyOptions(["--source=radar", "--days=3", "--edition=2026-12-01", "--dry-run"], NOW), {
      source: "radar",
      days: 3,
      editionDate: "2026-12-01",
      isDryRun: true,
      isHelp: false,
    });
  });

  it("rejects bad input instead of guessing", () => {
    for (const arg of ["--source=arxiv", "--days=0", "--edition=19-12-2026"]) {
      assert.throws(() => parseDailyOptions([arg], NOW), Error, arg);
    }
  });
});
