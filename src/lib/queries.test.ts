import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "../db/schema";
import { ksaInstitutions, paperAnalyses, paperInstitutions, papers } from "../db/schema";
import institutions from "../db/seed-data/institutions.json";
import {
  getDailyRadarFeed,
  getKsaTrackerFeed,
  getPaperById,
  KSA_PAGE_SIZE,
  RADAR_SEARCH_LIMIT,
  type Database,
} from "./queries";
import { isUuid, parseKsaParams, parseRadarParams, type RawSearchParams } from "./search-params";
import type { KsaInstitutionSlug } from "./types";

// PGlite is real Postgres in memory, so these tests run the migrations and the exact SQL.
const client = new PGlite();
const db = drizzle(client, { schema });

before(() => migrate(db, { migrationsFolder: "drizzle" }));
after(() => client.close());
beforeEach(async () => {
  await db.delete(papers);
  await db.delete(ksaInstitutions);
  await db.insert(ksaInstitutions).values(institutions);
});

const NOW = new Date("2026-12-22T09:00:00Z");
const deps = { db, now: NOW };

type PaperInsert = typeof papers.$inferInsert;
type AnalysisInsert = typeof paperAnalyses.$inferInsert;

let sequence = 0;

/** Inserts a paper, optionally with institution links, and returns its ID. */
async function addPaper(
  overrides: Partial<PaperInsert> = {},
  slugs: KsaInstitutionSlug[] = [],
): Promise<string> {
  sequence += 1;
  const [row] = await db
    .insert(papers)
    .values({
      primarySource: "biorxiv",
      sourceId: `source-${sequence}`,
      doi: `10.1000/paper-${sequence}`,
      title: `Paper ${sequence}`,
      abstract: "An abstract about something unremarkable.",
      authors: [{ name: "A. Researcher" }, { name: "B. Other" }],
      journalOrServer: "bioRxiv",
      publishedAt: "2026-12-18",
      publicationStatus: "preprint",
      sourceUrl: `https://example.org/${sequence}`,
      inDailyRadar: true,
      inKsaTracker: slugs.length > 0,
      ...overrides,
    })
    .returning({ id: papers.id });
  if (slugs.length > 0) {
    const rows = await db.select().from(ksaInstitutions);
    await db.insert(paperInstitutions).values(
      slugs.map((slug) => ({
        paperId: row.id,
        institutionId: rows.find((institution) => institution.slug === slug)!.id,
      })),
    );
  }
  return row.id;
}

async function addAnalysis(paperId: string, overrides: Partial<AnalysisInsert> = {}): Promise<void> {
  await db.insert(paperAnalyses).values({
    paperId,
    editionDate: "2026-12-21",
    triageStatus: "selected",
    summaryWhatFound: "Something was found.",
    summaryWhyMatters: "It matters.",
    methodsAndTools: { experimental_methods: ["RNA-seq"], ai_models_tools: [], stated_in_abstract: true },
    approachType: "wet_lab",
    pillars: ["genomics"],
    ksaRelevanceScore: 3,
    ksaRelevanceReason: "A concrete reason.",
    modelUsed: "mock-model",
    promptVersion: "v1.0",
    analyzedAt: new Date("2026-12-21T06:00:00Z"),
    ...overrides,
  });
}

/** A Daily Radar paper selected for an edition. */
async function addRadarPaper(
  edition: string,
  analysis: Partial<AnalysisInsert> = {},
  paper: Partial<PaperInsert> = {},
  slugs: KsaInstitutionSlug[] = [],
): Promise<string> {
  const id = await addPaper(paper, slugs);
  await addAnalysis(id, { editionDate: edition, ...analysis });
  return id;
}

const radar = (raw: RawSearchParams = {}) => getDailyRadarFeed(parseRadarParams(raw), deps);
const ksa = (raw: RawSearchParams = {}) => getKsaTrackerFeed(parseKsaParams(raw), deps);
const ids = (items: ReadonlyArray<{ id: string }>) => items.map(({ id }) => id);

describe("getDailyRadarFeed", () => {
  it("returns an empty feed when nothing is published", async () => {
    const rejected = await addPaper();
    await addAnalysis(rejected, { triageStatus: "rejected", editionDate: null });

    const feed = await radar();
    assert.deepEqual(feed.items, []);
    assert.equal(feed.activeEditionDate, null);
    assert.equal(feed.latestEditionDate, null);
    assert.equal(feed.prevEditionDate, null);
    assert.equal(feed.nextEditionDate, null);
    assert.equal(feed.editionTotalCount, 0);
    assert.deepEqual(feed.pillarCounts, { all: 0, genomics: 0, biomanufacturing: 0, vaccines: 0, desert_agbio: 0 });
    assert.deepEqual(feed.approachCounts, { all: 0, wet_lab: 0, computational_ai: 0, hybrid: 0 });
  });

  it("defaults to the most recent edition, not today's date", async () => {
    await addRadarPaper("2026-12-17");
    const newest = await addRadarPaper("2026-12-19");

    const feed = await radar();
    assert.equal(feed.mode, "edition");
    assert.equal(feed.activeEditionDate, "2026-12-19");
    assert.equal(feed.latestEditionDate, "2026-12-19");
    assert.deepEqual(ids(feed.items), [newest]);
    assert.equal(feed.prevEditionDate, "2026-12-17");
    assert.equal(feed.nextEditionDate, null);
  });

  it("navigates between editions across gaps", async () => {
    const oldest = await addRadarPaper("2026-12-15");
    await addRadarPaper("2026-12-18");
    await addRadarPaper("2026-12-21");

    const middle = await radar({ date: "2026-12-18" });
    assert.equal(middle.activeEditionDate, "2026-12-18");
    assert.equal(middle.prevEditionDate, "2026-12-15");
    assert.equal(middle.nextEditionDate, "2026-12-21");

    const first = await radar({ date: "2026-12-15" });
    assert.deepEqual(ids(first.items), [oldest]);
    assert.equal(first.prevEditionDate, null);
    assert.equal(first.nextEditionDate, "2026-12-18");
  });

  it("shows an empty day between editions and links to its neighbours", async () => {
    await addRadarPaper("2026-12-15");
    await addRadarPaper("2026-12-18");

    const feed = await radar({ date: "2026-12-16" });
    assert.equal(feed.activeEditionDate, "2026-12-16");
    assert.deepEqual(feed.items, []);
    assert.equal(feed.editionTotalCount, 0);
    assert.equal(feed.prevEditionDate, "2026-12-15");
    assert.equal(feed.nextEditionDate, "2026-12-18");
  });

  it("falls back to the latest edition for a malformed date", async () => {
    await addRadarPaper("2026-12-19");
    assert.equal((await radar({ date: "2026-02-30" })).activeEditionDate, "2026-12-19");
  });

  it("shows only papers whose newest analysis selected them", async () => {
    const selected = await addRadarPaper("2026-12-21");
    const ksaOnly = await addPaper();
    await addAnalysis(ksaOnly, { triageStatus: "ksa_only", editionDate: null });
    const rejected = await addPaper();
    await addAnalysis(rejected, { triageStatus: "rejected", editionDate: "2026-12-21" });
    await addPaper();

    const feed = await radar();
    assert.deepEqual(ids(feed.items), [selected]);
    assert.equal(feed.editionTotalCount, 1);
  });

  it("reads only the newest prompt version, so a re-run never duplicates a paper", async () => {
    const moved = await addRadarPaper("2026-12-19", { promptVersion: "v1.0", ksaRelevanceScore: 2 });
    await addAnalysis(moved, {
      editionDate: "2026-12-21",
      promptVersion: "v1.1",
      ksaRelevanceScore: 5,
      summaryWhatFound: "Rewritten by v1.1.",
      analyzedAt: new Date("2026-12-21T07:00:00Z"),
    });
    const dropped = await addRadarPaper("2026-12-18", { promptVersion: "v1.0" });
    await addAnalysis(dropped, {
      promptVersion: "v1.1",
      triageStatus: "rejected",
      editionDate: null,
      analyzedAt: new Date("2026-12-21T07:00:00Z"),
    });

    const latest = await radar();
    assert.deepEqual(ids(latest.items), [moved]);
    assert.equal(latest.items[0].analysis.promptVersion, "v1.1");
    assert.equal(latest.items[0].analysis.summaryWhatFound, "Rewritten by v1.1.");
    // Neither paper's old edition survives: 12-19 and 12-18 are gone from navigation.
    assert.equal(latest.prevEditionDate, null);
    assert.deepEqual(ids((await radar({ date: "2026-12-19" })).items), []);
    assert.deepEqual(ids((await radar({ window: "7d" })).items), [moved]);
    assert.deepEqual(ids((await radar({ q: "Paper" })).items), [moved]);
  });

  it("orders by KSA relevance, then edition, publication date and ID", async () => {
    const low = await addRadarPaper("2026-12-21", { ksaRelevanceScore: 2 });
    const high = await addRadarPaper("2026-12-21", { ksaRelevanceScore: 5 });
    const olderPublished = await addRadarPaper("2026-12-21", { ksaRelevanceScore: 4 }, { publishedAt: "2026-12-10" });
    const newerPublished = await addRadarPaper("2026-12-21", { ksaRelevanceScore: 4 }, { publishedAt: "2026-12-20" });
    const tiedA = await addRadarPaper("2026-12-21", { ksaRelevanceScore: 3 });
    const tiedB = await addRadarPaper("2026-12-21", { ksaRelevanceScore: 3 });
    const [firstTied, secondTied] = [tiedA, tiedB].sort();

    assert.deepEqual(ids((await radar()).items), [high, newerPublished, olderPublished, firstTied, secondTied, low]);

    const olderEdition = await addRadarPaper("2026-12-18", { ksaRelevanceScore: 5 });
    const window = await radar({ window: "7d" });
    assert.deepEqual(ids(window.items).slice(0, 2), [high, olderEdition]);
  });

  it("covers the 7 days up to the latest edition in window mode", async () => {
    const latest = await addRadarPaper("2026-12-19");
    const edge = await addRadarPaper("2026-12-13");
    await addRadarPaper("2026-12-12");

    const feed = await radar({ window: "7d", date: "2026-12-13" });
    assert.equal(feed.mode, "window");
    assert.deepEqual(new Set(ids(feed.items)), new Set([latest, edge]));
    assert.equal(feed.activeEditionDate, null);
    assert.equal(feed.latestEditionDate, "2026-12-19");
    assert.equal(feed.prevEditionDate, null);
    assert.equal(feed.nextEditionDate, null);
    assert.equal(feed.editionTotalCount, 2);
  });

  it("counts the whole edition before any filter", async () => {
    await addRadarPaper(
      "2026-12-21",
      { approachType: "wet_lab", pillars: ["genomics"] },
      { publicationStatus: "peer_reviewed", codeUrls: ["https://github.com/a/b"] },
      ["kaust", "ksu"],
    );
    await addRadarPaper("2026-12-21", { approachType: "computational_ai", pillars: ["vaccines"] }, {}, ["kfshrc"]);
    await addRadarPaper("2026-12-21", { approachType: "computational_ai", pillars: ["desert_agbio"] });
    await addRadarPaper("2026-12-21", { approachType: null, pillars: ["genomics"] });
    await addRadarPaper("2026-12-20", { approachType: "hybrid" }, { codeUrls: ["https://github.com/c/d"] }, ["kaust"]);

    const expected = {
      editionTotalCount: 4,
      editionKsaCount: 2,
      editionCodeCount: 1,
    };
    for (const raw of [{}, { pillar: "vaccines" }, { approach: "hybrid", status: "preprint", code: "1" }]) {
      const feed = await radar(raw);
      const { editionTotalCount, editionKsaCount, editionCodeCount } = feed;
      assert.deepEqual(
        { editionTotalCount, editionKsaCount, editionCodeCount },
        expected,
        JSON.stringify(raw),
      );
    }

    const window = await radar({ window: "7d" });
    assert.equal(window.editionTotalCount, 5);
    assert.equal(window.editionKsaCount, 3);
    assert.equal(window.editionCodeCount, 2);
    assert.equal(window.approachCounts.hybrid, 1);
  });

  it("counts each option with every other filter and the search applied", async () => {
    const add = (
      approachType: "wet_lab" | "computational_ai",
      pillars: Array<"genomics" | "vaccines">,
      paper: Partial<PaperInsert> = {},
    ) => addRadarPaper("2026-12-21", { approachType, pillars }, paper);
    await add("wet_lab", ["genomics"], { title: "Camel atlas", publicationStatus: "peer_reviewed" });
    await add("wet_lab", ["genomics", "vaccines"], { codeUrls: ["https://github.com/a/b"] });
    await add("computational_ai", ["genomics"], { title: "Camel model" });
    await add("computational_ai", ["vaccines"], { publicationStatus: "peer_reviewed" });

    const all = await radar();
    // A paper with two pillars counts under both, so pillars can add up to more than "all".
    assert.deepEqual(all.pillarCounts, { all: 4, genomics: 3, biomanufacturing: 0, vaccines: 2, desert_agbio: 0 });
    assert.deepEqual(all.approachCounts, { all: 4, wet_lab: 2, computational_ai: 2, hybrid: 0 });
    assert.deepEqual(all.statusCounts, { all: 4, peer_reviewed: 2, preprint: 2 });

    // A filter narrows the other counts but not its own.
    const genomics = await radar({ pillar: "genomics" });
    assert.deepEqual(genomics.pillarCounts, all.pillarCounts);
    assert.deepEqual(genomics.approachCounts, { all: 3, wet_lab: 2, computational_ai: 1, hybrid: 0 });
    assert.deepEqual(genomics.statusCounts, { all: 3, peer_reviewed: 1, preprint: 2 });

    const combined = await radar({ pillar: "genomics", approach: "wet_lab", code: "1" });
    assert.deepEqual(combined.pillarCounts, { all: 1, genomics: 1, biomanufacturing: 0, vaccines: 1, desert_agbio: 0 });
    assert.deepEqual(combined.approachCounts, { all: 1, wet_lab: 1, computational_ai: 0, hybrid: 0 });
    assert.deepEqual(combined.statusCounts, { all: 1, peer_reviewed: 0, preprint: 1 });

    const search = await radar({ q: "camel", status: "preprint" });
    assert.deepEqual(search.statusCounts, { all: 2, peer_reviewed: 1, preprint: 1 });
    assert.deepEqual(search.approachCounts, { all: 1, wet_lab: 0, computational_ai: 1, hybrid: 0 });

    // The promise behind the numbers: choosing an option returns exactly its count.
    for (const approach of ["wet_lab", "computational_ai", "hybrid"] as const) {
      const chosen = await radar({ pillar: "genomics", approach });
      assert.equal(chosen.items.length, genomics.approachCounts[approach], approach);
    }
  });

  it("applies each filter and their combinations", async () => {
    const genomicsWetPeer = await addRadarPaper(
      "2026-12-21",
      { approachType: "wet_lab", pillars: ["genomics", "biomanufacturing"] },
      { publicationStatus: "peer_reviewed", codeUrls: ["https://github.com/a/b"] },
    );
    const vaccinesAiPreprint = await addRadarPaper("2026-12-21", { approachType: "computational_ai", pillars: ["vaccines"] });
    const agbioHybridPeer = await addRadarPaper(
      "2026-12-21",
      { approachType: "hybrid", pillars: ["desert_agbio"] },
      { publicationStatus: "peer_reviewed" },
    );

    const cases: Array<[RawSearchParams, string[]]> = [
      [{ pillar: "genomics" }, [genomicsWetPeer]],
      [{ pillar: "biomanufacturing" }, [genomicsWetPeer]],
      [{ pillar: "desert_agbio" }, [agbioHybridPeer]],
      [{ approach: "computational_ai" }, [vaccinesAiPreprint]],
      [{ status: "peer_reviewed" }, [genomicsWetPeer, agbioHybridPeer]],
      [{ status: "preprint" }, [vaccinesAiPreprint]],
      [{ code: "1" }, [genomicsWetPeer]],
      [{ status: "peer_reviewed", approach: "hybrid" }, [agbioHybridPeer]],
      [{ status: "peer_reviewed", code: "true", pillar: "genomics" }, [genomicsWetPeer]],
      [{ pillar: "vaccines", status: "peer_reviewed" }, []],
    ];
    for (const [raw, expected] of cases) {
      assert.deepEqual(new Set(ids((await radar(raw)).items)), new Set(expected), JSON.stringify(raw));
    }
  });

  it("searches every edition with websearch syntax and survives punctuation", async () => {
    const palm = await addRadarPaper("2026-12-15", {}, { title: "Drought tolerance loci in date palm cultivars" });
    const salt = await addRadarPaper("2026-12-21", {}, { title: "Salt-tolerant wheat", abstract: "Drought response in desert soils." });
    await addRadarPaper("2026-12-21", {}, { title: "Vaccine adjuvants" });
    const rejected = await addPaper({ title: "Drought in rejected paper" });
    await addAnalysis(rejected, { triageStatus: "rejected", editionDate: null });

    const feed = await radar({ q: "drought", date: "2026-12-21", window: "7d" });
    assert.equal(feed.mode, "search");
    assert.deepEqual(new Set(ids(feed.items)), new Set([palm, salt]));
    assert.equal(feed.activeEditionDate, null);
    assert.equal(feed.prevEditionDate, null);
    assert.equal(feed.nextEditionDate, null);
    // Search spans every edition, so the baseline is every selected paper.
    assert.equal(feed.editionTotalCount, 3);

    assert.deepEqual(ids((await radar({ q: '"date palm"' })).items), [palm]);
    assert.deepEqual(ids((await radar({ q: '"palm date"' })).items), []);
    assert.deepEqual(ids((await radar({ q: "drought -wheat" })).items), [palm]);
    assert.deepEqual(ids((await radar({ q: "salt-tolerant" })).items), [salt]);

    for (const q of ['"unbalanced', "((( & | !", "'; DROP TABLE papers; --", ":*", "the and of", "-", "\\"]) {
      const result = await radar({ q });
      assert.ok(Array.isArray(result.items), q);
    }
    assert.equal((await db.select().from(papers)).length, 4);
  });

  it("caps a search but not an edition, and still counts every match", async () => {
    const total = RADAR_SEARCH_LIMIT + 3;
    for (let index = 0; index < total; index += 1) {
      await addRadarPaper("2026-12-21", { ksaRelevanceScore: index < 3 ? 1 : 4 });
    }
    const search = await radar({ q: "paper" });
    assert.equal(search.items.length, RADAR_SEARCH_LIMIT);
    assert.equal(search.matchCount, total);
    // The least relevant papers are the ones left out.
    assert.ok(search.items.every(({ analysis }) => analysis.ksaRelevanceScore === 4));

    const edition = await radar();
    assert.equal(edition.items.length, total);
    assert.equal(edition.matchCount, total);
    assert.equal((await radar({ approach: "hybrid" })).matchCount, 0);
  });

  it("survives values that Postgres itself rejects", async () => {
    const id = await addRadarPaper("2026-12-21", {}, { title: "Salt tolerance" });
    assert.deepEqual(ids((await radar({ q: "sa\0lt" })).items), [id]);
    assert.deepEqual(ids((await radar({ date: "0000-01-01" })).items), [id]);
    assert.deepEqual((await ksa({ q: "a\0b" })).items, []);
  });

  it("returns a co-authored paper once, with every institution in a fixed order", async () => {
    const shared = await addRadarPaper("2026-12-21", {}, {}, ["ksu", "kaimrc", "kaust"]);

    const feed = await radar();
    assert.deepEqual(ids(feed.items), [shared]);
    assert.deepEqual(
      feed.items[0].ksaInstitutions.map(({ slug }) => slug),
      ["kaust", "ksu", "kaimrc"],
    );
    assert.deepEqual(feed.items[0].ksaInstitutions[0], {
      slug: "kaust",
      shortName: "KAUST",
      fullName: "King Abdullah University of Science and Technology",
    });
    assert.equal(feed.editionKsaCount, 1);
  });

  it("returns the fields a card needs", async () => {
    const id = await addRadarPaper(
      "2026-12-21",
      { ksaRelevanceScore: 4, pillars: ["vaccines"] },
      { title: "Card paper", codeUrls: ["https://github.com/a/b"], publicationStatus: "peer_reviewed" },
    );
    const [item] = (await radar()).items;
    assert.equal(item.id, id);
    assert.equal(item.title, "Card paper");
    assert.equal(item.publishedAt, "2026-12-18");
    assert.deepEqual(item.authors, [{ name: "A. Researcher" }, { name: "B. Other" }]);
    assert.deepEqual(item.codeUrls, ["https://github.com/a/b"]);
    assert.equal(item.analysis.ksaRelevanceScore, 4);
    assert.deepEqual(item.analysis.pillars, ["vaccines"]);
    assert.equal(item.analysis.editionDate, "2026-12-21");
    assert.deepEqual(item.analysis.methodsAndTools?.experimental_methods, ["RNA-seq"]);
    assert.deepEqual(item.ksaInstitutions, []);
  });
});

describe("getPaperById", () => {
  /** A database that fails the test if any query reaches it. */
  const unreachable = new Proxy({} as Database, {
    get: () => {
      throw new Error("queried the database");
    },
  });

  it("returns null for a malformed ID without querying", async () => {
    for (const id of ["not-a-uuid", "", "123", "00000000-0000-0000-0000-00000000000g", "'; select 1; --"]) {
      assert.equal(await getPaperById(id, { db: unreachable }), null, id);
    }
    assert.equal(isUuid("3F2504E0-4F89-11D3-9A0C-0305E82C3301"), true);
  });

  it("returns null for a well-formed ID that matches nothing", async () => {
    assert.equal(await getPaperById("00000000-0000-4000-8000-000000000000", { db }), null);
  });

  it("returns the paper with its newest analysis and institutions", async () => {
    const id = await addRadarPaper(
      "2026-12-19",
      { promptVersion: "v1.0" },
      { abstract: "The original abstract.", publishedDoi: "10.1038/x" },
      ["kfshrc", "kaust"],
    );
    await addAnalysis(id, { promptVersion: "v1.1", analyzedAt: new Date("2026-12-22T00:00:00Z") });

    const paper = await getPaperById(id.toUpperCase(), { db });
    assert.ok(paper);
    assert.equal(paper.id, id);
    assert.equal(paper.abstract, "The original abstract.");
    assert.equal(paper.publishedDoi, "10.1038/x");
    assert.equal(paper.inKsaTracker, true);
    assert.equal(paper.analysis?.promptVersion, "v1.1");
    assert.deepEqual(paper.ksaInstitutions.map(({ slug }) => slug), ["kaust", "kfshrc"]);
  });

  it("returns a paper without any analysis", async () => {
    const id = await addPaper({ inDailyRadar: false, inKsaTracker: true, abstract: null }, ["ksu"]);
    const paper = await getPaperById(id, { db });
    assert.ok(paper);
    assert.equal(paper.analysis, null);
    assert.equal(paper.abstract, null);
    assert.deepEqual(paper.ksaInstitutions.map(({ slug }) => slug), ["ksu"]);
  });
});

describe("getKsaTrackerFeed", () => {
  /** A tracker paper; `analysis` null stores none. */
  async function addKsaPaper(
    slugs: KsaInstitutionSlug[],
    paper: Partial<PaperInsert> = {},
    analysis: Partial<AnalysisInsert> | null = {},
  ): Promise<string> {
    const id = await addPaper({ primarySource: "openalex", inDailyRadar: false, publishedAt: "2026-12-20", ...paper }, slugs);
    if (analysis) {
      await addAnalysis(id, { triageStatus: "ksa_only", editionDate: null, ...analysis });
    }
    return id;
  }

  it("counts 30 days per institution, biotech and total, in a fixed order", async () => {
    await addKsaPaper(["kaust", "ksu"]);
    await addKsaPaper(["kaust"], {}, { triageStatus: "selected", editionDate: "2026-12-21" });
    await addKsaPaper(["kaust"], {}, { triageStatus: "rejected" });
    await addKsaPaper(["kaust"], {}, { pillars: [] });
    await addKsaPaper(["kaust"], {}, null);
    await addKsaPaper(["kaust"], { publishedAt: "2026-11-23" });
    await addKsaPaper(["kaust"], { publishedAt: "2026-11-22" });
    // Dated ahead of today (12-22), as journal issues often are.
    await addKsaPaper(["kaust"], { publishedAt: "2027-01-10" });
    // Linked but not in the tracker feed, as can happen for a radar paper with a KSA author.
    await addPaper({ inKsaTracker: false }, ["kaimrc"]);

    const { institutionStats } = await ksa();
    assert.deepEqual(
      institutionStats.map(({ slug, shortName, biotechCount, totalCount }) => ({ slug, shortName, biotechCount, totalCount })),
      [
        { slug: "kaust", shortName: "KAUST", biotechCount: 4, totalCount: 7 },
        { slug: "kfshrc", shortName: "KFSH&RC", biotechCount: 0, totalCount: 0 },
        { slug: "ksu", shortName: "KSU", biotechCount: 1, totalCount: 1 },
        { slug: "kaimrc", shortName: "KAIMRC", biotechCount: 0, totalCount: 0 },
      ],
    );

    // The stats ignore the feed's own filters.
    assert.deepEqual((await ksa({ institution: "ksu", range: "all", scope: "all" })).institutionStats, institutionStats);
  });

  it("shows biotech papers by default and every tracker paper in the all scope", async () => {
    const biotech = await addKsaPaper(["kaust"], { publishedAt: "2026-12-21" });
    const rejected = await addKsaPaper(["kaust"], { publishedAt: "2026-12-20" }, { triageStatus: "rejected", summaryWhatFound: null });
    const unanalyzed = await addKsaPaper(["kaust"], { publishedAt: "2026-12-19", abstract: null }, null);
    const noPillar = await addKsaPaper(["kaust"], { publishedAt: "2026-12-18" }, { pillars: [] });
    await addPaper({ inKsaTracker: false });

    const biotechFeed = await ksa();
    assert.deepEqual(ids(biotechFeed.items), [biotech]);
    assert.equal(biotechFeed.totalCount, 1);

    const allFeed = await ksa({ scope: "all" });
    assert.deepEqual(ids(allFeed.items), [biotech, rejected, unanalyzed, noPillar]);
    assert.equal(allFeed.items[2].analysis, null);
    assert.equal(allFeed.items[1].analysis?.summaryWhatFound, null);
  });

  it("filters by institution, pillar, status and search", async () => {
    const kaustGenomics = await addKsaPaper(["kaust"], { title: "Camel genome assembly" }, { pillars: ["genomics"] });
    const ksuVaccines = await addKsaPaper(
      ["ksu"],
      { title: "MERS vaccine trial", publicationStatus: "peer_reviewed" },
      { pillars: ["vaccines"] },
    );
    const both = await addKsaPaper(["kaust", "kfshrc"], { title: "Newborn genome screening" }, { pillars: ["genomics"] });

    const cases: Array<[RawSearchParams, string[]]> = [
      [{ institution: "kaust" }, [kaustGenomics, both]],
      [{ institution: "kfshrc" }, [both]],
      [{ institution: "kaimrc" }, []],
      [{ pillar: "vaccines" }, [ksuVaccines]],
      [{ status: "peer_reviewed" }, [ksuVaccines]],
      [{ q: "genome" }, [kaustGenomics, both]],
      [{ q: "genome", institution: "kfshrc" }, [both]],
      [{ q: '"vaccine trial" OR camel' }, [kaustGenomics, ksuVaccines]],
      [{ q: "((( '" }, []],
    ];
    for (const [raw, expected] of cases) {
      assert.deepEqual(new Set(ids((await ksa(raw)).items)), new Set(expected), JSON.stringify(raw));
    }
  });

  it("returns a collaboration once with both badges", async () => {
    const id = await addKsaPaper(["kfshrc", "kaust"]);
    const feed = await ksa({ scope: "all" });
    assert.deepEqual(ids(feed.items), [id]);
    assert.equal(feed.totalCount, 1);
    assert.deepEqual(feed.items[0].ksaInstitutions.map(({ shortName }) => shortName), ["KAUST", "KFSH&RC"]);
  });

  it("limits the timeframe to 30 days, 90 days or all time", async () => {
    const ahead = await addKsaPaper(["kaust"], { publishedAt: "2027-01-10" });
    const recent = await addKsaPaper(["kaust"], { publishedAt: "2026-11-23" });
    const quarter = await addKsaPaper(["kaust"], { publishedAt: "2026-09-24" });
    const old = await addKsaPaper(["kaust"], { publishedAt: "2026-09-23" });

    assert.deepEqual(ids((await ksa()).items), [ahead, recent]);
    assert.deepEqual(ids((await ksa({ range: "90d" })).items), [ahead, recent, quarter]);
    assert.deepEqual(ids((await ksa({ range: "all" })).items), [ahead, recent, quarter, old]);
  });

  it("orders by publication date, then KSA relevance with unanalyzed papers last, then ID", async () => {
    const newest = await addKsaPaper(["kaust"], { publishedAt: "2026-12-21" }, { ksaRelevanceScore: 1 });
    const sameDayHigh = await addKsaPaper(["kaust"], { publishedAt: "2026-12-20" }, { ksaRelevanceScore: 5 });
    const sameDayNone = await addKsaPaper(["kaust"], { publishedAt: "2026-12-20" }, null);
    const sameDayLow = await addKsaPaper(["kaust"], { publishedAt: "2026-12-20" }, { ksaRelevanceScore: 2 });

    assert.deepEqual(ids((await ksa({ scope: "all" })).items), [newest, sameDayHigh, sameDayLow, sameDayNone]);
  });

  it("paginates 20 at a time and clamps a page past the end", async () => {
    const total = KSA_PAGE_SIZE * 2 + 5;
    for (let index = 0; index < total; index += 1) {
      await addKsaPaper(["kaust"], { publishedAt: `2026-12-${String(1 + (index % 20)).padStart(2, "0")}` });
    }

    const first = await ksa();
    assert.equal(first.totalCount, total);
    assert.equal(first.totalPages, 3);
    assert.equal(first.page, 1);
    assert.equal(first.items.length, KSA_PAGE_SIZE);

    const last = await ksa({ page: "3" });
    assert.equal(last.page, 3);
    assert.equal(last.items.length, 5);

    const all = [...ids(first.items), ...ids((await ksa({ page: "2" })).items), ...ids(last.items)];
    assert.equal(new Set(all).size, total, "pages overlap or skip papers");

    const beyond = await ksa({ page: "99" });
    assert.equal(beyond.page, 3);
    assert.deepEqual(ids(beyond.items), ids(last.items));
  });

  it("reports one empty page when nothing matches", async () => {
    const feed = await ksa({ institution: "kaimrc", page: "4" });
    assert.deepEqual(feed.items, []);
    assert.equal(feed.totalCount, 0);
    assert.equal(feed.page, 1);
    assert.equal(feed.totalPages, 1);
    assert.equal(feed.institutionStats.length, 4);
  });

  it("uses the newest analysis to decide biotech scope", async () => {
    const id = await addKsaPaper(["kaust"], {}, { promptVersion: "v1.0" });
    await addAnalysis(id, {
      promptVersion: "v1.1",
      triageStatus: "rejected",
      editionDate: null,
      analyzedAt: new Date("2026-12-22T00:00:00Z"),
    });
    assert.deepEqual(ids((await ksa()).items), []);
    assert.deepEqual(ids((await ksa({ scope: "all" })).items), [id]);
    assert.equal((await ksa()).institutionStats[0].biotechCount, 0);
    assert.equal(
      (await db.select().from(paperAnalyses).where(eq(paperAnalyses.paperId, id))).length,
      2,
    );
  });
});
