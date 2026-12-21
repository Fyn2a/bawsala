import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "../../src/db/schema";
import { paperAnalyses, papers, pipelineRuns } from "../../src/db/schema";
import { words } from "../lib/test-helpers";
import { runLogged } from "../orchestrator";
import { analyzeFeed, createRunLog } from "../run-steps";
import { AiRequestError, type AiClient } from "./client";
import { runKsaAnalysis, runRadarAnalysis, toRunOutcome, type AnalysisOptions } from "./processor";
import { PROMPT_VERSION, type PromptPaperInput } from "./prompts";
import type { PaperAnalysisOutput, PaperTriageOutput } from "./schemas";
import { makeAnalysis, makeTriage } from "./test-helpers";

const client = new PGlite();
const db = drizzle(client, { schema });

before(() => migrate(db, { migrationsFolder: "drizzle" }));
after(() => client.close());
beforeEach(async () => {
  await db.delete(papers);
  await db.delete(pipelineRuns);
});

const NOW = new Date("2026-12-19T08:00:00Z");
const EDITION = "2026-12-19";

/** Stores a paper whose title is its key in the mock replies, and returns its ID. */
async function addPaper(title: string, overrides: Partial<typeof papers.$inferInsert> = {}): Promise<string> {
  const [row] = await db
    .insert(papers)
    .values({
      primarySource: "biorxiv",
      sourceId: title,
      doi: `10.1000/${title.replaceAll(" ", "-")}`,
      title,
      abstract: `${words(100)} scRNA-seq ESM-2`,
      journalOrServer: "bioRxiv",
      publishedAt: "2026-12-18",
      publicationStatus: "preprint",
      sourceUrl: "https://example.org/paper",
      inDailyRadar: true,
      ...overrides,
    })
    .returning({ id: papers.id });
  return row.id;
}
const ksaPaper = { inDailyRadar: false, inKsaTracker: true } as const;

type Replies = {
  triage?: Record<string, Partial<PaperTriageOutput> | Error>;
  analysis?: Record<string, Partial<PaperAnalysisOutput> | Error>;
};

/** Every triage costs 10 + 1 tokens and every brief 100 + 20. */
function createMockAi({ triage = {}, analysis = {} }: Replies = {}) {
  const triaged: PromptPaperInput[] = [];
  const analyzed: PromptPaperInput[] = [];
  const aiClient: AiClient = {
    model: "mock-model",
    async triagePaper(input) {
      triaged.push(input);
      const reply = triage[input.title];
      if (reply instanceof Error) {
        throw reply;
      }
      return { data: makeTriage(reply), usage: { inputTokens: 10, outputTokens: 1 } };
    },
    async analyzePaper(input) {
      analyzed.push(input);
      const reply = analysis[input.title];
      if (reply instanceof Error) {
        throw reply;
      }
      return { data: makeAnalysis(reply), usage: { inputTokens: 100, outputTokens: 20 } };
    },
  };
  return { aiClient, triaged, analyzed };
}

type TestOptions = Partial<AnalysisOptions> & Pick<AnalysisOptions, "aiClient">;
const defaults = { db, log: () => {}, findCodeUrls: async () => [] as string[] };
const radar = (options: TestOptions, editionDate?: string) =>
  runRadarAnalysis({ ...defaults, now: NOW, editionDate, ...options });
const ksa = (options: TestOptions) => runKsaAnalysis({ ...defaults, ...options });

const titles = (inputs: readonly PromptPaperInput[]) => inputs.map(({ title }) => title).sort();
async function analysisOf(paperId: string) {
  const rows = await db.select().from(paperAnalyses).where(eq(paperAnalyses.paperId, paperId));
  assert.ok(rows.length <= 1);
  return rows[0];
}
const analysisCount = async () => (await db.select().from(paperAnalyses)).length;
const statusOf = async (paperId: string) => (await analysisOf(paperId))?.triageStatus;

describe("runRadarAnalysis", () => {
  it("stores full briefs for selected papers and verdicts for rejected ones", async () => {
    const good = await addPaper("good");
    const low = await addPaper("low");
    const { aiClient, analyzed } = createMockAi({
      triage: { low: { ksa_relevance_score: 2, one_line_reason: "Mouse physiology only." } },
    });
    const result = await radar({ aiClient });

    const brief = await analysisOf(good);
    assert.equal(brief.triageStatus, "selected");
    assert.equal(brief.editionDate, EDITION);
    assert.equal(brief.summaryWhatFound, makeAnalysis().summary_what_found);
    assert.equal(brief.summaryWhyMatters, makeAnalysis().summary_why_matters);
    assert.deepEqual(brief.methodsAndTools, makeAnalysis().methods_and_tools);
    assert.equal(brief.approachType, "computational_ai");
    assert.deepEqual(brief.pillars, ["genomics"]);
    assert.equal(brief.ksaRelevanceReason, makeAnalysis().ksa_relevance_reason);
    assert.equal(brief.modelUsed, "mock-model");
    assert.equal(brief.promptVersion, PROMPT_VERSION);

    const rejection = await analysisOf(low);
    assert.equal(rejection.triageStatus, "rejected");
    assert.equal(rejection.editionDate, null);
    assert.equal(rejection.ksaRelevanceScore, 2);
    assert.equal(rejection.ksaRelevanceReason, "Mouse physiology only.");
    assert.equal(rejection.summaryWhatFound, null);

    assert.deepEqual(titles(analyzed), ["good"]);
    assert.deepEqual([result.analyzedCount, result.selectedCount, result.rejectedCount], [2, 1, 1]);
    assert.deepEqual(result.usage, { inputTokens: 120, outputTokens: 22 });
  });

  it("does nothing on a second run", async () => {
    await addPaper("good");
    await addPaper("low");
    const replies = { triage: { low: { ksa_relevance_score: 1 } } } as const;
    await radar({ aiClient: createMockAi(replies).aiClient });
    const stored = await db.select().from(paperAnalyses).orderBy(paperAnalyses.id);

    const second = createMockAi(replies);
    const result = await radar({ aiClient: second.aiClient });
    assert.deepEqual([second.triaged.length, second.analyzed.length, result.analyzedCount], [0, 0, 0]);
    assert.deepEqual(await db.select().from(paperAnalyses).orderBy(paperAnalyses.id), stored);
  });

  it("analyzes a paper again under a new prompt version", async () => {
    const id = await addPaper("good");
    await db.insert(paperAnalyses).values({
      paperId: id,
      triageStatus: "rejected",
      ksaRelevanceScore: 1,
      modelUsed: "old",
      promptVersion: "v0.9",
    });
    const result = await radar({ aiClient: createMockAi().aiClient });
    assert.equal(result.selectedCount, 1);
    assert.equal((await db.select().from(paperAnalyses)).length, 2);
  });

  it("only reads recent radar papers that have an abstract, newest first up to the limit", async () => {
    await addPaper("newest", { publishedAt: "2026-12-19" });
    await addPaper("recent", { publishedAt: "2026-12-12" });
    await addPaper("too old", { publishedAt: "2026-12-11" });
    await addPaper("no abstract", { abstract: null });
    await addPaper("ksa feed", ksaPaper);

    const limited = createMockAi();
    await radar({ aiClient: limited.aiClient, limit: 1, isDryRun: true });
    assert.deepEqual(titles(limited.triaged), ["newest"]);
    const all = createMockAi();
    await radar({ aiClient: all.aiClient });
    assert.deepEqual(titles(all.triaged), ["newest", "recent"]);
  });

  it("applies the pillar cap across runs of the same edition", async () => {
    for (let index = 0; index < 3; index += 1) {
      await addPaper(`first ${index}`);
    }
    await radar({ aiClient: createMockAi().aiClient }, EDITION);
    for (let index = 0; index < 3; index += 1) {
      await addPaper(`second ${index}`);
    }
    const result = await radar({ aiClient: createMockAi().aiClient }, EDITION);
    assert.deepEqual([result.selectedCount, result.rejectedCount], [1, 2]);
  });

  it("leaves papers for the next edition when this one is full", async () => {
    const pillars = ["genomics", "vaccines", "desert_agbio"] as const;
    for (let index = 0; index < 12; index += 1) {
      const id = await addPaper(`published ${index}`);
      await db.insert(paperAnalyses).values({
        paperId: id,
        editionDate: EDITION,
        triageStatus: "selected",
        pillars: [pillars[index % 3]],
        ksaRelevanceScore: 4,
        modelUsed: "m",
        promptVersion: PROMPT_VERSION,
      });
    }
    const waiting = await addPaper("waiting");
    const today = createMockAi();
    await radar({ aiClient: today.aiClient });
    assert.equal(today.triaged.length, 0);
    assert.equal(await statusOf(waiting), undefined);

    await radar({ aiClient: createMockAi().aiClient }, "2026-12-20");
    assert.equal((await analysisOf(waiting)).editionDate, "2026-12-20");
  });

  it("upgrades a ksa_only paper to selected, and keeps its brief when it is not picked", async () => {
    const both = await addPaper("both", ksaPaper);
    await ksa({ aiClient: createMockAi().aiClient });
    assert.equal(await statusOf(both), "ksa_only");
    const original = await analysisOf(both);
    await db.update(papers).set({ inDailyRadar: true });

    await radar({ aiClient: createMockAi({ triage: { both: { ksa_relevance_score: 2 } } }).aiClient });
    assert.deepEqual(await analysisOf(both), original);

    const mock = createMockAi();
    await radar({ aiClient: mock.aiClient });
    assert.equal(mock.triaged[0].isKsaAuthored, true);
    const upgraded = await analysisOf(both);
    assert.equal(upgraded.id, original.id);
    assert.deepEqual([upgraded.triageStatus, upgraded.editionDate], ["selected", EDITION]);
  });

  it("rejects a paper whose full brief scores below the cutoff", async () => {
    const id = await addPaper("overrated");
    const { aiClient } = createMockAi({ analysis: { overrated: { ksa_relevance_score: 2 } } });
    const result = await radar({ aiClient });
    const row = await analysisOf(id);
    assert.deepEqual([row.triageStatus, row.editionDate, row.summaryWhatFound], ["rejected", null, null]);
    assert.deepEqual([result.selectedCount, result.rejectedCount, result.briefs.length], [0, 1, 0]);
  });

  it("does not store methods that the abstract does not name", async () => {
    const id = await addPaper("guessed", { abstract: words(100) });
    const output: string[] = [];
    await radar({ aiClient: createMockAi().aiClient, log: (message) => void output.push(message) });
    assert.deepEqual((await analysisOf(id)).methodsAndTools, {
      experimental_methods: [],
      ai_models_tools: [],
      stated_in_abstract: false,
    });
    assert.ok(output.some((message) => message.startsWith("[grounding]") && message.includes("scRNA-seq; ESM-2")));
  });

  it("writes nothing on a dry run but returns the briefs", async () => {
    const id = await addPaper("good");
    const { aiClient } = createMockAi();
    const result = await radar({
      aiClient,
      isDryRun: true,
      findCodeUrls: async () => ["https://github.com/lab/tool"],
    });
    assert.equal(result.briefs.length, 1);
    assert.deepEqual(result.briefs[0].codeUrls, ["https://github.com/lab/tool"]);
    assert.equal(await statusOf(id), undefined);
    assert.deepEqual((await db.select().from(papers))[0].codeUrls, []);
  });
});

describe("code link enrichment", () => {
  it("looks up selected papers that have a DOI and no link, and stores what it finds", async () => {
    await addPaper("missing");
    await addPaper("has code", { codeUrls: ["https://github.com/lab/known"] });
    await addPaper("no doi", { doi: null });
    await addPaper("low");
    const lookups: string[] = [];
    const { aiClient } = createMockAi({ triage: { low: { ksa_relevance_score: 2 } } });
    const result = await radar({
      aiClient,
      findCodeUrls: async (doi) => {
        lookups.push(doi);
        return ["https://github.com/Lab/Tool", "https://github.com/lab/tool", "https://zenodo.org/records/1"];
      },
    });
    assert.deepEqual(lookups, ["10.1000/missing"]);

    const rows = await db.select().from(papers);
    const codeUrls = Object.fromEntries(rows.map((row) => [row.title, row.codeUrls]));
    assert.deepEqual(codeUrls, {
      missing: ["https://github.com/Lab/Tool", "https://zenodo.org/records/1"],
      "has code": ["https://github.com/lab/known"],
      "no doi": [],
      low: [],
    });
    const recovered = result.briefs.filter(({ recoveredCodeUrls }) => recoveredCodeUrls.length > 0);
    assert.deepEqual(recovered.map(({ title }) => title), ["missing"]);
  });
});

describe("runKsaAnalysis", () => {
  it("stores briefs as ksa_only and off-pillar papers as rejected", async () => {
    const fits = await addPaper("fits", ksaPaper);
    const general = await addPaper("general", ksaPaper);
    const { aiClient, triaged } = createMockAi({
      triage: { general: { is_biotech_relevant: false, pillars: [], ksa_relevance_score: 5 } },
    });
    const result = await ksa({ aiClient });

    assert.ok(triaged.every(({ isKsaAuthored }) => isKsaAuthored));
    const brief = await analysisOf(fits);
    assert.deepEqual([brief.triageStatus, brief.editionDate], ["ksa_only", null]);
    assert.ok(brief.summaryWhatFound);
    assert.equal(await statusOf(general), "rejected");
    assert.deepEqual([result.selectedCount, result.rejectedCount], [1, 1]);

    const second = createMockAi();
    await ksa({ aiClient: second.aiClient });
    assert.equal(second.triaged.length, 0);
  });

  it("skips noise and short abstracts without letting them use up the limit", async () => {
    await addPaper("Rare anemia: a case report", { ...ksaPaper, publishedAt: "2026-12-19" });
    await addPaper("short", { ...ksaPaper, publishedAt: "2026-12-19", abstract: words(79) });
    await addPaper("fits", ksaPaper);
    const { aiClient, triaged } = createMockAi();
    await ksa({ aiClient, limit: 1 });
    assert.deepEqual(titles(triaged), ["fits"]);
    assert.equal((await db.select().from(paperAnalyses)).length, 1);
  });

  it("caps the briefs per run and leaves the rest for the next one", async () => {
    for (let index = 0; index < 32; index += 1) {
      await addPaper(`paper ${index}`, ksaPaper);
    }
    assert.equal((await ksa({ aiClient: createMockAi().aiClient })).selectedCount, 30);
    assert.equal((await ksa({ aiClient: createMockAi().aiClient })).selectedCount, 2);
  });

  it("briefs KSA papers that only lost their radar place to the pillar cap", async () => {
    for (let index = 0; index < 5; index += 1) {
      await addPaper(`paper ${index}`, { inKsaTracker: true });
    }
    await addPaper("off topic", { inKsaTracker: true });
    const offTopic = { is_biotech_relevant: false, pillars: ["genomics"] } satisfies Partial<PaperTriageOutput>;
    await radar({ aiClient: createMockAi({ triage: { "off topic": offTopic } }).aiClient });

    const mock = createMockAi();
    await ksa({ aiClient: mock.aiClient });
    assert.equal(mock.triaged.length, 1);
    assert.equal(await analysisCount(), 6);
    const statuses = (await db.select().from(paperAnalyses)).map(({ triageStatus }) => triageStatus);
    assert.deepEqual(statuses.sort(), ["ksa_only", "rejected", ...Array(4).fill("selected")]);
  });
});

describe("late KSA attribution", () => {
  const low = { ksa_relevance_score: 2 } as const;

  it("judges a low-scored radar rejection again once OpenAlex shows a KSA author", async () => {
    const id = await addPaper("late");
    await radar({ aiClient: createMockAi({ triage: { late: low } }).aiClient });
    assert.equal(await statusOf(id), "rejected");
    await db.update(papers).set({ inKsaTracker: true });

    const mock = createMockAi({ triage: { late: { ksa_relevance_score: 5 } } });
    await ksa({ aiClient: mock.aiClient });
    assert.equal(mock.triaged[0].isKsaAuthored, true);
    assert.equal(await statusOf(id), "ksa_only");
  });

  it("does so only once, whether triage or the brief rejects it", async () => {
    await addPaper("low triage", { inKsaTracker: true });
    await addPaper("low brief", { inKsaTracker: true });
    const lowTriage = { triage: { "low triage": low, "low brief": low } };
    await radar({ aiClient: createMockAi(lowTriage).aiClient });
    await ksa({
      aiClient: createMockAi({ triage: { "low triage": low }, analysis: { "low brief": low } }).aiClient,
    });
    const again = createMockAi();
    await ksa({ aiClient: again.aiClient });
    assert.equal(again.triaged.length, 0);
  });
});

describe("edition window", () => {
  it("follows the edition date and keeps later papers out of a past edition", async () => {
    await addPaper("in window", { publishedAt: "2026-12-01" });
    await addPaper("too late", { publishedAt: "2026-12-06" });
    await addPaper("too old", { publishedAt: "2026-11-27" });
    const past = createMockAi();
    await radar({ aiClient: past.aiClient }, "2026-12-05");
    assert.deepEqual(titles(past.triaged), ["in window"]);
  });

  it("accepts papers dated ahead in the current edition", async () => {
    await addPaper("next issue", { publishedAt: "2027-01-15" });
    assert.equal((await radar({ aiClient: createMockAi().aiClient })).selectedCount, 1);
  });
});

describe("daily quota", () => {
  const spent = () => new AiRequestError("HTTP 429: per day", { inputTokens: 0, outputTokens: 0 }, true);

  it("stops calling the model and keeps papers that lost only to the caps for the next run", async () => {
    const analysis: Record<string, Error> = {};
    for (let index = 0; index < 6; index += 1) {
      await addPaper(`paper ${index}`);
      analysis[`paper ${index}`] = spent();
    }
    const low = await addPaper("low");
    const mock = createMockAi({ analysis, triage: { low: { ksa_relevance_score: 1 } } });
    const result = await radar({ aiClient: mock.aiClient });

    // Three briefs were already in flight; the fourth is never requested.
    assert.equal(mock.analyzed.length, 3);
    assert.deepEqual(result.errors, { gemini_quota: "HTTP 429: per day" });
    assert.equal(toRunOutcome(result).status, "partial");
    assert.equal(await analysisCount(), 1);
    assert.equal(await statusOf(low), "rejected");

    const next = await radar({ aiClient: createMockAi().aiClient });
    assert.deepEqual([next.selectedCount, next.rejectedCount], [4, 2]);
  });

  it("stops during triage too", async () => {
    const triage: Record<string, Error> = {};
    for (let index = 0; index < 10; index += 1) {
      await addPaper(`paper ${index}`, ksaPaper);
      triage[`paper ${index}`] = spent();
    }
    const mock = createMockAi({ triage });
    const result = await ksa({ aiClient: mock.aiClient });
    assert.equal(mock.triaged.length, 3);
    assert.equal(toRunOutcome(result).status, "failed");
  });
});

describe("failures", () => {
  it("records a failed paper, finishes the others and retries it on the next run", async () => {
    const good = await addPaper("good");
    const noTriage = await addPaper("no triage");
    const noBrief = await addPaper("no brief");
    const { aiClient } = createMockAi({
      triage: { "no triage": new AiRequestError("HTTP 503", { inputTokens: 7, outputTokens: 3 }) },
      analysis: { "no brief": new Error("malformed JSON") },
    });
    const result = await radar({ aiClient });

    assert.deepEqual(result.errors, {
      [noTriage]: "triage: HTTP 503",
      [noBrief]: "brief: malformed JSON",
    });
    assert.equal(await statusOf(good), "selected");
    assert.equal(await statusOf(noTriage), undefined);
    assert.equal(await statusOf(noBrief), undefined);
    // Two triages, one brief, and the tokens of the failed triage.
    assert.deepEqual(result.usage, { inputTokens: 127, outputTokens: 25 });
    assert.equal(toRunOutcome(result).status, "partial");

    const retry = createMockAi();
    await radar({ aiClient: retry.aiClient });
    assert.deepEqual(titles(retry.triaged), ["no brief", "no triage"]);
  });

  it("is failed only when every paper failed", async () => {
    await addPaper("bad");
    const { aiClient } = createMockAi({ triage: { bad: new Error("HTTP 401") } });
    assert.equal(toRunOutcome(await radar({ aiClient })).status, "failed");
    await db.delete(papers);
    assert.equal(toRunOutcome(await radar({ aiClient })).status, "success");
  });
});

describe("pipeline_runs", () => {
  it("logs one row with the counts, tokens and errors of the run", async () => {
    await addPaper("good", ksaPaper);
    const bad = await addPaper("bad", ksaPaper);
    const { aiClient } = createMockAi({ triage: { bad: new Error("HTTP 500") } });
    const output: string[] = [];
    await runLogged(createRunLog(db, "ksa_tracker"), () =>
      analyzeFeed("ksa_tracker", {
        ...defaults,
        aiClient,
        isInspect: true,
        log: (message) => void output.push(message),
      }),
    );

    const [run, ...others] = await db.select().from(pipelineRuns);
    assert.equal(others.length, 0);
    assert.equal(run.status, "partial");
    assert.ok(run.finishedAt);
    assert.deepEqual(
      [run.analyzedCount, run.selectedCount, run.inputTokens, run.outputTokens],
      [1, 1, 110, 21],
    );
    assert.deepEqual(run.errorSummary, { [bad]: "triage: HTTP 500" });
    assert.ok(output.some((message) => message.includes(makeAnalysis().ksa_relevance_reason)));
  });
});
