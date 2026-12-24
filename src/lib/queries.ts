import {
  and,
  arrayContains,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  lte,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type * as dbSchema from "../db/schema";
import { ksaInstitutions, paperAnalyses, paperInstitutions, papers } from "../db/schema";
import { isUuid, type KsaParams, type RadarParams } from "./search-params";
import {
  APPROACH_TYPES,
  KSA_INSTITUTION_SLUGS,
  PILLARS,
  PUBLICATION_STATUSES,
  type ApproachType,
  type KsaInstitutionSlug,
  type MethodsAndTools,
  type PaperAuthor,
  type Pillar,
  type PrimarySource,
  type PublicationStatus,
  type TriageStatus,
} from "./types";

/**
 * Read-only queries behind the web pages. Every function takes an optional `db` so tests can run
 * the real SQL against PGlite; pages leave it out and get the shared Supabase client.
 */

export type Database = PgDatabase<PgQueryResultHKT, typeof dbSchema>;

export type QueryDeps = {
  db?: Database;
  /** The KSA Tracker's rolling windows count back from this date (UTC). Defaults to now. */
  now?: Date;
};

export const KSA_PAGE_SIZE = 20;
export const RADAR_WINDOW_DAYS = 7;
/** Search spans every edition, so its results are capped. Editions and the 7-day window are not. */
export const RADAR_SEARCH_LIMIT = 50;
export const KSA_STATS_WINDOW_DAYS = 30;
const KSA_RANGE_DAYS = { "30d": 30, "90d": 90, all: null } as const;
const BIOTECH_TRIAGE_STATUSES: TriageStatus[] = ["selected", "ksa_only"];

export type InstitutionBadge = {
  slug: KsaInstitutionSlug;
  shortName: string;
  fullName: string;
};

export type AnalysisSummary = {
  editionDate: string | null;
  triageStatus: TriageStatus;
  summaryWhatFound: string | null;
  summaryWhyMatters: string | null;
  methodsAndTools: MethodsAndTools | null;
  approachType: ApproachType | null;
  pillars: Pillar[];
  ksaRelevanceScore: number;
  ksaRelevanceReason: string | null;
  modelUsed: string;
  promptVersion: string;
  analyzedAt: Date;
};

export type PaperSummary = {
  id: string;
  doi: string | null;
  primarySource: PrimarySource;
  title: string;
  authors: PaperAuthor[];
  journalOrServer: string;
  publishedAt: string;
  publicationStatus: PublicationStatus;
  publishedDoi: string | null;
  sourceUrl: string;
  codeUrls: string[];
  ksaInstitutions: InstitutionBadge[];
};

export type RadarItem = PaperSummary & { analysis: AnalysisSummary };
export type KsaItem = PaperSummary & { analysis: AnalysisSummary | null };
export type PaperDetail = PaperSummary & {
  abstract: string | null;
  inDailyRadar: boolean;
  inKsaTracker: boolean;
  analysis: AnalysisSummary | null;
};

export type PillarCounts = Record<"all" | Pillar, number>;
export type ApproachCounts = Record<"all" | ApproachType, number>;
export type StatusCounts = Record<"all" | PublicationStatus, number>;

/** `edition`: one day. `window`: the 7 days up to the latest edition. `search`: every edition. */
export type RadarMode = "edition" | "window" | "search";

export type DailyRadarFeed = {
  mode: RadarMode;
  items: RadarItem[];
  /** Papers that match the filters and search. Larger than `items` when a search hits its limit. */
  matchCount: number;
  /** The edition being shown, or null in window or search mode, or when nothing is published. */
  activeEditionDate: string | null;
  latestEditionDate: string | null;
  /** The nearest older edition; null in window or search mode and at the oldest edition. */
  prevEditionDate: string | null;
  /** The nearest newer edition; null in window or search mode and at the latest edition. */
  nextEditionDate: string | null;
  editionTotalCount: number;
  editionKsaCount: number;
  editionCodeCount: number;
  /**
   * Papers each option would show, given every other active filter and the search. The option's
   * own filter is left out, so the counts always match what choosing the option returns.
   */
  pillarCounts: PillarCounts;
  approachCounts: ApproachCounts;
  statusCounts: StatusCounts;
};

export type InstitutionStat = InstitutionBadge & { biotechCount: number; totalCount: number };

export type KsaTrackerFeed = {
  items: KsaItem[];
  totalCount: number;
  page: number;
  totalPages: number;
  institutionStats: InstitutionStat[];
};

async function resolveDb(deps: QueryDeps | undefined): Promise<Database> {
  if (deps?.db) {
    return deps.db;
  }
  // Imported lazily: the client module connects on load and throws when DATABASE_URL is unset.
  const { db } = await import("../db/client");
  return db;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function shiftIsoDate(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The first day of a window of `days` calendar days that ends on (and includes) `endDate`. */
function windowStart(endDate: string, days: number): string {
  return shiftIsoDate(endDate, -(days - 1));
}

/**
 * Each paper's newest analysis. Older prompt versions stay in the table, so every query that
 * reads analyses goes through this, or a re-run would show a paper twice.
 */
function latestAnalyses(db: Database) {
  return db
    .selectDistinctOn([paperAnalyses.paperId])
    .from(paperAnalyses)
    .orderBy(paperAnalyses.paperId, desc(paperAnalyses.analyzedAt), desc(paperAnalyses.id))
    .as("latest_analysis");
}
type LatestAnalyses = ReturnType<typeof latestAnalyses>;

function paperColumns() {
  return {
    id: papers.id,
    doi: papers.doi,
    primarySource: papers.primarySource,
    title: papers.title,
    authors: papers.authors,
    journalOrServer: papers.journalOrServer,
    publishedAt: papers.publishedAt,
    publicationStatus: papers.publicationStatus,
    publishedDoi: papers.publishedDoi,
    sourceUrl: papers.sourceUrl,
    codeUrls: papers.codeUrls,
  };
}

function analysisColumns(latest: LatestAnalyses) {
  return {
    // Keep a NOT NULL column first. On a left join Drizzle nulls the whole nested object when its
    // first column is null, so a nullable column here would hide analyses without an edition.
    triageStatus: latest.triageStatus,
    editionDate: latest.editionDate,
    summaryWhatFound: latest.summaryWhatFound,
    summaryWhyMatters: latest.summaryWhyMatters,
    methodsAndTools: latest.methodsAndTools,
    approachType: latest.approachType,
    pillars: latest.pillars,
    ksaRelevanceScore: latest.ksaRelevanceScore,
    ksaRelevanceReason: latest.ksaRelevanceReason,
    modelUsed: latest.modelUsed,
    promptVersion: latest.promptVersion,
    analyzedAt: latest.analyzedAt,
  };
}

/** Postgres's forgiving parser: unbalanced quotes or stray operators never raise an error. */
function matchesSearch(q: string): SQL {
  return sql`${papers.searchVector} @@ websearch_to_tsquery('english', ${q})`;
}

function hasCode(): SQL {
  return sql`cardinality(${papers.codeUrls}) > 0`;
}

function hasKsaInstitution(db: Database): SQL {
  return exists(
    db.select({ one: sql`1` }).from(paperInstitutions).where(eq(paperInstitutions.paperId, papers.id)),
  );
}

function hasInstitution(db: Database, slug: KsaInstitutionSlug): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(paperInstitutions)
      .innerJoin(ksaInstitutions, eq(ksaInstitutions.id, paperInstitutions.institutionId))
      .where(and(eq(paperInstitutions.paperId, papers.id), eq(ksaInstitutions.slug, slug))),
  );
}

function isKsaInstitutionSlug(value: string): value is KsaInstitutionSlug {
  return (KSA_INSTITUTION_SLUGS as readonly string[]).includes(value);
}

function bySlugOrder(a: { slug: KsaInstitutionSlug }, b: { slug: KsaInstitutionSlug }): number {
  return KSA_INSTITUTION_SLUGS.indexOf(a.slug) - KSA_INSTITUTION_SLUGS.indexOf(b.slug);
}

/** The tracked institutions on each paper, in the fixed KAUST, KFSH&RC, KSU, KAIMRC order. */
async function loadInstitutionBadges(db: Database, paperIds: string[]): Promise<Map<string, InstitutionBadge[]>> {
  const badges = new Map<string, InstitutionBadge[]>();
  if (paperIds.length === 0) {
    return badges;
  }
  const rows = await db
    .select({
      paperId: paperInstitutions.paperId,
      slug: ksaInstitutions.slug,
      shortName: ksaInstitutions.shortName,
      fullName: ksaInstitutions.fullName,
    })
    .from(paperInstitutions)
    .innerJoin(ksaInstitutions, eq(ksaInstitutions.id, paperInstitutions.institutionId))
    .where(inArray(paperInstitutions.paperId, paperIds));

  for (const { paperId, slug, shortName, fullName } of rows) {
    if (!isKsaInstitutionSlug(slug)) {
      continue;
    }
    const list = badges.get(paperId) ?? [];
    list.push({ slug, shortName, fullName });
    badges.set(paperId, list);
  }
  for (const list of badges.values()) {
    list.sort(bySlugOrder);
  }
  return badges;
}

type PaperRow = Omit<PaperSummary, "ksaInstitutions">;

/** A left-joined analysis that matched nothing arrives as null (see analysisColumns). */
function withBadges<P extends PaperRow>(
  row: P,
  badges: Map<string, InstitutionBadge[]>,
): P & { ksaInstitutions: InstitutionBadge[] } {
  return { ...row, ksaInstitutions: badges.get(row.id) ?? [] };
}

// ---------------------------------------------------------------------------------------------
// Daily Radar
// ---------------------------------------------------------------------------------------------

/** Every edition date with at least one paper whose newest analysis selected it, newest first. */
async function loadEditionDates(db: Database, latest: LatestAnalyses): Promise<string[]> {
  const rows = await db
    .selectDistinct({ editionDate: latest.editionDate })
    .from(latest)
    .where(and(eq(latest.triageStatus, "selected"), isNotNull(latest.editionDate)))
    .orderBy(desc(latest.editionDate));
  return rows.flatMap(({ editionDate }) => (editionDate ? [editionDate] : []));
}

function emptyRadarCounts() {
  return {
    matchCount: 0,
    editionTotalCount: 0,
    editionKsaCount: 0,
    editionCodeCount: 0,
    pillarCounts: { all: 0, genomics: 0, biomanufacturing: 0, vaccines: 0, desert_agbio: 0 },
    approachCounts: { all: 0, wet_lab: 0, computational_ai: 0, hybrid: 0 },
    statusCounts: { all: 0, peer_reviewed: 0, preprint: 0 },
  };
}

export async function getDailyRadarFeed(params: RadarParams, deps?: QueryDeps): Promise<DailyRadarFeed> {
  const db = await resolveDb(deps);
  const latest = latestAnalyses(db);
  const editionDates = await loadEditionDates(db, latest);
  const latestEditionDate = editionDates[0] ?? null;

  const mode: RadarMode = params.q ? "search" : params.window === "7d" ? "window" : "edition";
  const activeEditionDate = mode === "edition" ? (params.date ?? latestEditionDate) : null;

  if (latestEditionDate === null) {
    return {
      mode,
      items: [],
      activeEditionDate: null,
      latestEditionDate: null,
      prevEditionDate: null,
      nextEditionDate: null,
      ...emptyRadarCounts(),
    };
  }

  // A requested date that is not an edition still navigates to its nearest neighbours.
  const prevEditionDate =
    activeEditionDate === null ? null : (editionDates.find((date) => date < activeEditionDate) ?? null);
  const nextEditionDate =
    activeEditionDate === null ? null : (editionDates.findLast((date) => date > activeEditionDate) ?? null);

  const scope: SQL[] = [eq(latest.triageStatus, "selected"), isNotNull(latest.editionDate)];
  if (mode === "edition" && activeEditionDate) {
    scope.push(eq(latest.editionDate, activeEditionDate));
  } else if (mode === "window") {
    scope.push(
      gte(latest.editionDate, windowStart(latestEditionDate, RADAR_WINDOW_DAYS)),
      lte(latest.editionDate, latestEditionDate),
    );
  }

  const hasPillar = (pillar: Pillar) => arrayContains(latest.pillars, [pillar]);
  const hasApproach = (approach: ApproachType) => eq(latest.approachType, approach);
  const hasStatus = (status: PublicationStatus) => eq(papers.publicationStatus, status);
  const filters = {
    pillar: params.pillar && hasPillar(params.pillar),
    approach: params.approach && hasApproach(params.approach),
    status: params.status && hasStatus(params.status),
    code: params.code ? hasCode() : undefined,
    q: params.q ? matchesSearch(params.q) : undefined,
  };

  const countWhere = (...conditions: Array<SQL | undefined>) =>
    sql<number>`count(*) filter (where ${and(sql`true`, ...conditions)})::int`;
  /** Counts for one filter's options: every filter applies except that one. */
  const facet = <T extends string>(
    name: keyof typeof filters,
    options: readonly T[],
    matches: (option: T) => SQL,
  ) => {
    const others = Object.values({ ...filters, [name]: undefined });
    return {
      all: countWhere(...others),
      ...(Object.fromEntries(
        options.map((option) => [option, countWhere(...others, matches(option))]),
      ) as Record<T, SQL<number>>),
    };
  };

  const itemsQuery = db
    .select({ ...paperColumns(), analysis: analysisColumns(latest) })
    .from(papers)
    .innerJoin(latest, eq(latest.paperId, papers.id))
    .where(and(...scope, ...Object.values(filters)))
    .orderBy(desc(latest.ksaRelevanceScore), desc(latest.editionDate), desc(papers.publishedAt), asc(papers.id));
  const [countsQuery, rows] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        matching: countWhere(...Object.values(filters)),
        ksa: countWhere(hasKsaInstitution(db)),
        code: countWhere(hasCode()),
        pillars: facet("pillar", PILLARS, hasPillar),
        approaches: facet("approach", APPROACH_TYPES, hasApproach),
        statuses: facet("status", PUBLICATION_STATUSES, hasStatus),
      })
      .from(papers)
      .innerJoin(latest, eq(latest.paperId, papers.id))
      .where(and(...scope)),
    mode === "search" ? itemsQuery.limit(RADAR_SEARCH_LIMIT) : itemsQuery,
  ]);

  const counts = countsQuery[0];
  const badges = await loadInstitutionBadges(
    db,
    rows.map(({ id }) => id),
  );
  const items = rows.map((row) => withBadges(row, badges));

  return {
    mode,
    items,
    activeEditionDate,
    latestEditionDate,
    prevEditionDate,
    nextEditionDate,
    matchCount: counts.matching,
    editionTotalCount: counts.total,
    editionKsaCount: counts.ksa,
    editionCodeCount: counts.code,
    pillarCounts: counts.pillars,
    approachCounts: counts.approaches,
    statusCounts: counts.statuses,
  };
}

// ---------------------------------------------------------------------------------------------
// Paper brief
// ---------------------------------------------------------------------------------------------

/** Null for a malformed ID (never sent to Postgres, which would raise on the cast) or a missing paper. */
export async function getPaperById(id: string, deps?: QueryDeps): Promise<PaperDetail | null> {
  if (!isUuid(id)) {
    return null;
  }
  const db = await resolveDb(deps);
  const latest = latestAnalyses(db);
  const [row] = await db
    .select({
      ...paperColumns(),
      abstract: papers.abstract,
      inDailyRadar: papers.inDailyRadar,
      inKsaTracker: papers.inKsaTracker,
      analysis: analysisColumns(latest),
    })
    .from(papers)
    .leftJoin(latest, eq(latest.paperId, papers.id))
    .where(eq(papers.id, id.toLowerCase()))
    .limit(1);
  if (!row) {
    return null;
  }
  return withBadges(row, await loadInstitutionBadges(db, [row.id]));
}

// ---------------------------------------------------------------------------------------------
// KSA Research Tracker
// ---------------------------------------------------------------------------------------------

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isBiotech(latest: LatestAnalyses): SQL {
  return and(
    inArray(latest.triageStatus, BIOTECH_TRIAGE_STATUSES),
    sql`cardinality(${latest.pillars}) > 0`,
  ) as SQL;
}

/**
 * Tracker papers from the last 30 days, per institution, in the fixed slug order. Like the feed,
 * this has no upper date limit, because journals often date an issue ahead of its publication.
 */
async function loadInstitutionStats(
  db: Database,
  latest: LatestAnalyses,
  today: string,
): Promise<InstitutionStat[]> {
  const since = windowStart(today, KSA_STATS_WINDOW_DAYS);
  const rows = await db
    .select({
      slug: ksaInstitutions.slug,
      shortName: ksaInstitutions.shortName,
      fullName: ksaInstitutions.fullName,
      biotechCount: sql<number>`count(${papers.id}) filter (where ${isBiotech(latest)})::int`,
      totalCount: sql<number>`count(${papers.id})::int`,
    })
    .from(ksaInstitutions)
    .leftJoin(paperInstitutions, eq(paperInstitutions.institutionId, ksaInstitutions.id))
    .leftJoin(
      papers,
      and(
        eq(papers.id, paperInstitutions.paperId),
        eq(papers.inKsaTracker, true),
        gte(papers.publishedAt, since),
      ),
    )
    .leftJoin(latest, eq(latest.paperId, papers.id))
    .groupBy(ksaInstitutions.id);

  return rows
    .flatMap((row) => (isKsaInstitutionSlug(row.slug) ? [{ ...row, slug: row.slug }] : []))
    .sort(bySlugOrder);
}

export async function getKsaTrackerFeed(params: KsaParams, deps?: QueryDeps): Promise<KsaTrackerFeed> {
  const db = await resolveDb(deps);
  const latest = latestAnalyses(db);
  const today = toIsoDate(deps?.now ?? new Date());

  const where: SQL[] = [eq(papers.inKsaTracker, true)];
  if (params.scope === "biotech") {
    where.push(isBiotech(latest));
  }
  if (params.institution) {
    where.push(hasInstitution(db, params.institution));
  }
  if (params.pillar) {
    where.push(arrayContains(latest.pillars, [params.pillar]));
  }
  if (params.status) {
    where.push(eq(papers.publicationStatus, params.status));
  }
  const rangeDays = KSA_RANGE_DAYS[params.range];
  if (rangeDays !== null) {
    where.push(gte(papers.publishedAt, windowStart(today, rangeDays)));
  }
  if (params.q) {
    where.push(matchesSearch(params.q));
  }

  const [[{ total }], institutionStats] = await Promise.all([
    db
      .select({ total: count() })
      .from(papers)
      .leftJoin(latest, eq(latest.paperId, papers.id))
      .where(and(...where)),
    loadInstitutionStats(db, latest, today),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / KSA_PAGE_SIZE));
  // A page past the end shows the last page rather than an empty feed.
  const page = Math.min(Math.max(1, Math.trunc(params.page) || 1), totalPages);

  const rows =
    total === 0
      ? []
      : await db
          .select({ ...paperColumns(), analysis: analysisColumns(latest) })
          .from(papers)
          .leftJoin(latest, eq(latest.paperId, papers.id))
          .where(and(...where))
          .orderBy(desc(papers.publishedAt), sql`${latest.ksaRelevanceScore} desc nulls last`, asc(papers.id))
          .limit(KSA_PAGE_SIZE)
          .offset((page - 1) * KSA_PAGE_SIZE);

  const badges = await loadInstitutionBadges(
    db,
    rows.map(({ id }) => id),
  );
  return {
    items: rows.map((row) => withBadges(row, badges)),
    totalCount: total,
    page,
    totalPages,
    institutionStats,
  };
}
