import assert from "node:assert/strict";
import { after, before, beforeEach, it } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import * as schema from "../src/db/schema";
import { ksaInstitutions, paperInstitutions, papers } from "../src/db/schema";
import institutions from "../src/db/seed-data/institutions.json";
import { makePaper } from "./lib/test-helpers";
import type { RawPaper } from "./lib/types";
import { upsertPapers } from "./loader";

// PGlite is real Postgres running in memory, so these tests cover the migrations and the SQL.
const client = new PGlite();
const db = drizzle(client, { schema });

before(() => migrate(db, { migrationsFolder: "drizzle" }));
after(() => client.close());
beforeEach(async () => {
  await db.delete(papers);
  await db.delete(ksaInstitutions);
  await db.insert(ksaInstitutions).values(institutions);
});

const loadRadar = (...batch: RawPaper[]) => upsertPapers(batch, { feed: "daily_radar", db });
const loadKsa = (...batch: RawPaper[]) => upsertPapers(batch, { feed: "ksa_tracker", db });

const openAlexCopy = makePaper({
  primarySource: "openalex",
  sourceId: "W1",
  ksaInstitutionSlugs: ["kaust", "ksu"],
  codeUrls: ["https://github.com/lab/tool"],
});

it("does nothing for an empty batch", async () => {
  assert.deepEqual(await loadRadar(), { fetchedCount: 0, newCount: 0, mergedCount: 0 });
});

it("inserts more papers than fit in one statement, and nothing on a re-run", async () => {
  const batch = Array.from({ length: 250 }, (_, index) =>
    makePaper({ sourceId: `id-${index}`, doi: `10.1000/${index}` }),
  );
  assert.deepEqual(await loadRadar(...batch), { fetchedCount: 250, newCount: 250, mergedCount: 0 });
  assert.deepEqual(await loadRadar(...batch), { fetchedCount: 250, newCount: 0, mergedCount: 250 });
  assert.equal((await db.select().from(papers)).length, 250);
});

it("merges the two feeds into one row with its institution links", async () => {
  await loadRadar(makePaper());
  assert.equal((await loadKsa(openAlexCopy)).newCount, 0);
  await loadKsa(openAlexCopy);

  const rows = await db.select().from(papers);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].inDailyRadar, true);
  assert.equal(rows[0].inKsaTracker, true);
  assert.deepEqual(rows[0].codeUrls, ["https://github.com/lab/tool"]);
  assert.equal((await db.select().from(paperInstitutions)).length, 2);
});

it("joins a journal article to its preprint through published_doi", async () => {
  await loadRadar(makePaper({ publishedDoi: "10.1038/journal" }));
  await loadRadar(
    makePaper({
      primarySource: "pubmed",
      sourceId: "42",
      doi: "10.1038/journal",
      title: "Retitled for the journal",
      publicationStatus: "peer_reviewed",
    }),
  );
  const rows = await db.select().from(papers);
  assert.deepEqual(rows.map((row) => row.publicationStatus), ["peer_reviewed"]);
});

it("finds title matches whichever side lacks the DOI", async () => {
  const withoutDoi = makePaper({ primarySource: "pubmed", sourceId: "42", doi: null });
  await loadRadar(makePaper());
  assert.equal((await loadRadar(withoutDoi)).newCount, 0);

  await db.delete(papers);
  await loadRadar(withoutDoi);
  assert.equal((await loadRadar(makePaper())).newCount, 0);
  assert.equal((await db.select().from(papers))[0].doi, makePaper().doi);
});

it("applies the title window to each paper, not to the whole batch", async () => {
  const old = makePaper({ publishedAt: "2024-01-01" });
  await loadRadar(old);
  const outlier = makePaper({ sourceId: "x", doi: "10.1000/x", title: "Other", publishedAt: "2023-12-01" });
  const recent = makePaper({ primarySource: "pubmed", sourceId: "42", doi: null });
  assert.equal((await loadRadar(outlier, recent)).newCount, 2);
});

it("stores nothing when any part of the batch fails", async () => {
  await db.delete(ksaInstitutions);
  await assert.rejects(loadKsa(openAlexCopy), /npm run db:seed/);
  assert.equal((await db.select().from(papers)).length, 0);
});
