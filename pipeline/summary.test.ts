import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RunOutcome } from "./orchestrator";
import {
  collectSecrets,
  formatConsoleOutcome,
  formatMask,
  formatPartialWarning,
  formatStepSummary,
  type DailySummary,
  type FeedResult,
} from "./summary";

const DATABASE_URL = "postgresql://postgres.projectref:p%40ssword@db.example.com:6543/postgres";

const makeFeed = (
  outcome: Partial<RunOutcome> = {},
  runType: FeedResult["runType"] = "daily_radar",
): FeedResult => ({
  runType,
  outcome: {
    status: "success",
    fetchedCount: 120,
    newCount: 30,
    errors: {},
    analysis: { analyzedCount: 25, selectedCount: 8, inputTokens: 41000, outputTokens: 9000 },
    ...outcome,
  },
});

const makeSummary = (overrides: Partial<DailySummary> = {}): DailySummary => ({
  editionDate: "2026-12-24",
  isDryRun: false,
  model: "gemini-test",
  feeds: [makeFeed()],
  ...overrides,
});

const manyErrors = (count: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`paper-${index}`, "analysis: timeout"]));

describe("formatConsoleOutcome", () => {
  it("shows counts and tokens", () => {
    assert.equal(
      formatConsoleOutcome(makeFeed(), false),
      "daily_radar: success (fetched 120, new 30, analyzed 25, briefs 8, input tokens 41000, output tokens 9000)",
    );
  });

  it("shows zeros when the AI stage did not run", () => {
    assert.equal(
      formatConsoleOutcome(makeFeed({ analysis: undefined }), true),
      "daily_radar: success (fetched 120, dry run, nothing written, analyzed 0, briefs 0, input tokens 0, output tokens 0)",
    );
  });
});

describe("formatStepSummary", () => {
  it("renders the metadata and one row per feed", () => {
    const feeds = [makeFeed(), makeFeed({ status: "failed", analysis: undefined }, "ksa_tracker")];
    assert.equal(
      formatStepSummary(makeSummary({ feeds })),
      [
        "## Bawsala SA daily pipeline",
        "",
        "- **Edition:** 2026-12-24",
        "- **Mode:** live",
        "- **Gemini model:** `gemini-test`",
        "",
        "| Feed | Status | Fetched | New | Analyzed | Briefs | Input Tokens | Output Tokens |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
        "| `daily_radar` | success | 120 | 30 | 25 | 8 | 41000 | 9000 |",
        "| `ksa_tracker` | failed | 120 | 30 | 0 | 0 | 0 | 0 |",
        "",
      ].join("\n"),
    );
  });

  it("marks a dry run whose AI stage was skipped", () => {
    const markdown = formatStepSummary(makeSummary({ isDryRun: true, model: undefined }));
    assert.match(markdown, /\*\*Mode:\*\* dry-run/);
    assert.match(markdown, /\*\*Gemini model:\*\* not used/);
  });

  it("lists errors under their feed", () => {
    const feed = makeFeed({ status: "partial", errors: { pubmed: "HTTP 503" } });
    assert.ok(
      formatStepSummary(makeSummary({ feeds: [feed] })).endsWith(
        "\n\n### Errors\n\n**`daily_radar`** (1)\n\n- `pubmed`: `HTTP 503`\n",
      ),
    );
  });

  it("keeps each error on one short line that cannot add Markdown", () => {
    const errors = { arxiv: `a\r\n| b \`c\` ${"x".repeat(1000)}`, biorxiv: "" };
    const markdown = formatStepSummary(makeSummary({ feeds: [makeFeed({ errors })] }));
    const line = markdown.split("\n").find((text) => text.startsWith("- `arxiv`")) ?? "";
    assert.match(line, /^- `arxiv`: `a \| b 'c' x+…`$/);
    assert.ok(line.length < 330);
    assert.match(markdown, /- `biorxiv`: `\(empty\)`/);
  });

  it("caps the number of errors", () => {
    const markdown = formatStepSummary(makeSummary({ feeds: [makeFeed({ errors: manyErrors(25) })] }));
    assert.equal(markdown.match(/^- `paper-/gm)?.length, 20);
    assert.match(markdown, /…and 5 more, see the log/);
  });

  it("reports a run that stopped before any feed finished", () => {
    const markdown = formatStepSummary(makeSummary({ feeds: [], fatalError: "connection refused" }));
    assert.match(markdown, /No feed finished\./);
    assert.match(markdown, /### Errors\n\n- `connection refused`/);
  });
});

describe("formatPartialWarning", () => {
  it("warns only about partial runs", () => {
    assert.equal(formatPartialWarning(makeFeed()), undefined);
    assert.equal(formatPartialWarning(makeFeed({ status: "failed", errors: { fetch: "down" } })), undefined);
    assert.equal(
      formatPartialWarning(makeFeed({ status: "partial", errors: { pubmed: "HTTP 503" } })),
      "::warning title=Partial pipeline run::daily_radar finished partial. pubmed: HTTP 503",
    );
  });

  it("stays on one escaped line and shortens long lists", () => {
    const errors = { gemini_quota: "100% used\n::error::fake", ...manyErrors(4) };
    const warning = formatPartialWarning(makeFeed({ status: "partial", errors })) ?? "";
    assert.ok(!warning.includes("\n"));
    assert.match(warning, /100%25 used ::error::fake/);
    assert.match(warning, /; and 2 more$/);
  });
});

describe("secrets", () => {
  it("collects the values and the parts of DATABASE_URL", () => {
    const secrets = collectSecrets({ DATABASE_URL, GEMINI_API_KEY: "gemini-key", NCBI_EMAIL: "", PATH: "/usr/bin" });
    assert.deepEqual(
      new Set(secrets),
      new Set([DATABASE_URL, "gemini-key", "db.example.com", "postgres.projectref", "p%40ssword", "p@ssword"]),
    );
    assert.deepEqual(collectSecrets({}), []);
    assert.deepEqual(collectSecrets({ DATABASE_URL: "not a url" }), ["not a url"]);
  });

  it("escapes masks, so that GitHub decodes them back to the exact value", () => {
    assert.equal(formatMask("p%25ss"), "::add-mask::p%2525ss");
  });

  it("hides them in summaries and warnings, even where the text is cut", () => {
    const secrets = collectSecrets({ DATABASE_URL });
    const errors = {
      fetch: `getaddrinfo ENOTFOUND db.example.com for ${DATABASE_URL}`,
      analysis: `${"x".repeat(295)}p@ssword`,
    };
    const feed = makeFeed({ status: "partial", errors });
    const summary = makeSummary({ feeds: [feed], fatalError: "no access for postgres.projectref" });
    for (const text of [formatStepSummary(summary, secrets), formatPartialWarning(feed, secrets) ?? ""]) {
      assert.match(text, /ENOTFOUND \*\*\* for \*\*\*/);
      assert.doesNotMatch(text, /example\.com|projectref|p@ss|p%40/);
    }
  });
});
