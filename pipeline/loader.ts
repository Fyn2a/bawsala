import { and, between, eq, getTableColumns, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type * as dbSchema from "../src/db/schema";
import { ksaInstitutions, paperInstitutions, papers } from "../src/db/schema";
import type { KsaInstitutionSlug, PipelineRunType } from "../src/lib/types";
import { shiftIsoDate } from "./lib/dates";
import type { RawPaper } from "./lib/types";
import { planUpserts, TITLE_MATCH_WINDOW_DAYS, titleKey, type StoredPaper } from "./merge";

export type UpsertResult = {
  fetchedCount: number;
  newCount: number;
  mergedCount: number;
};

export type Database = PgDatabase<PgQueryResultHKT, typeof dbSchema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const INSERT_CHUNK_SIZE = 100;
/** Arbitrary constant that identifies this lock among Postgres advisory locks. */
const LOADER_LOCK_ID = 7_220_261;

function storedPaperColumns() {
  const { searchVector, ingestedAt, ...columns } = getTableColumns(papers);
  void searchVector;
  void ingestedAt;
  return columns;
}

/** Rows that share a DOI, a published DOI or a source ID with the batch. */
async function findByIdentifiers(tx: Transaction, batch: readonly RawPaper[]): Promise<StoredPaper[]> {
  const dois = [...new Set(batch.flatMap(({ doi, publishedDoi }) => [doi, publishedDoi]))].filter(
    (doi) => doi !== null,
  );
  const conditions: Array<SQL | undefined> = [];
  if (dois.length > 0) {
    conditions.push(inArray(papers.doi, dois), inArray(papers.publishedDoi, dois));
  }
  for (const source of new Set(batch.map((paper) => paper.primarySource))) {
    const sourceIds = batch.filter((paper) => paper.primarySource === source).map((paper) => paper.sourceId);
    conditions.push(and(eq(papers.primarySource, source), inArray(papers.sourceId, sourceIds)));
  }
  return tx
    .select(storedPaperColumns())
    .from(papers)
    .where(or(...conditions));
}

/** Rows with the same normalized title. Titles are normalized in TypeScript, not in SQL. */
async function findByTitle(tx: Transaction, batch: readonly RawPaper[]): Promise<StoredPaper[]> {
  const titled = batch.filter((paper) => titleKey(paper.title) !== null);
  if (titled.length === 0) {
    return [];
  }
  // A title match needs one side without a DOI. Papers that have one can only match the few rows
  // that lack it. The others get a window around their own date, not the whole batch's range,
  // which a single old paper could stretch over years of rows.
  const datesWithoutDoi = new Set(titled.filter(({ doi }) => doi === null).map(({ publishedAt }) => publishedAt));
  const candidates = await tx
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .where(
      or(
        isNull(papers.doi),
        ...[...datesWithoutDoi].map((date) =>
          between(
            papers.publishedAt,
            shiftIsoDate(date, -TITLE_MATCH_WINDOW_DAYS),
            shiftIsoDate(date, TITLE_MATCH_WINDOW_DAYS),
          ),
        ),
      ),
    );

  const batchTitles = new Set(titled.map((paper) => titleKey(paper.title)));
  const matchingIds = candidates.filter(({ title }) => batchTitles.has(titleKey(title))).map(({ id }) => id);
  return matchingIds.length > 0
    ? tx.select(storedPaperColumns()).from(papers).where(inArray(papers.id, matchingIds))
    : [];
}

async function loadInstitutionIds(tx: Transaction): Promise<Map<string, string>> {
  const rows = await tx.select({ id: ksaInstitutions.id, slug: ksaInstitutions.slug }).from(ksaInstitutions);
  return new Map(rows.map(({ id, slug }) => [slug, id]));
}

function chunk<Item>(items: readonly Item[], size: number): Item[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}

/**
 * Stores a batch, merging records of papers that are already known. The batch is atomic:
 * either all of it is stored or none of it is. Safe to re-run.
 */
export async function upsertPapers(
  batch: RawPaper[],
  { feed, db }: { feed: PipelineRunType; db: Database },
): Promise<UpsertResult> {
  if (batch.length === 0) {
    return { fetchedCount: 0, newCount: 0, mergedCount: 0 };
  }

  return db.transaction(async (tx) => {
    // Overlapping runs would both see a paper as new. The lock is released when the transaction ends.
    await tx.execute(sql`select pg_advisory_xact_lock(${LOADER_LOCK_ID})`);

    const byIdentifier = await findByIdentifiers(tx, batch);
    const byTitle = await findByTitle(tx, batch);
    const stored = new Map([...byIdentifier, ...byTitle].map((paper) => [paper.id, paper]));
    const plan = planUpserts(batch, [...stored.values()], feed);

    for (const rows of chunk(plan.inserts, INSERT_CHUNK_SIZE)) {
      await tx.insert(papers).values(rows);
    }
    for (const { id, patch } of plan.updates) {
      await tx.update(papers).set(patch).where(eq(papers.id, id));
    }

    if (plan.links.length > 0) {
      const institutionIds = await loadInstitutionIds(tx);
      const resolveId = (slug: KsaInstitutionSlug): string => {
        const id = institutionIds.get(slug);
        if (!id) {
          throw new Error(`Institution "${slug}" is missing. Run "npm run db:seed" first.`);
        }
        return id;
      };
      const links = plan.links.map(({ paperId, slug }) => ({ paperId, institutionId: resolveId(slug) }));
      for (const rows of chunk(links, INSERT_CHUNK_SIZE)) {
        await tx.insert(paperInstitutions).values(rows).onConflictDoNothing();
      }
    }

    return { fetchedCount: batch.length, newCount: plan.newCount, mergedCount: plan.mergedCount };
  });
}
