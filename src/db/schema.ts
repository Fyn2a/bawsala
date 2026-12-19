import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

// Relative import: drizzle-kit loads this file without the "@/*" path alias.
import {
  APPROACH_TYPES,
  PIPELINE_RUN_STATUSES,
  PIPELINE_RUN_TYPES,
  PRIMARY_SOURCES,
  PUBLICATION_STATUSES,
  TRIAGE_STATUSES,
  type MethodsAndTools,
  type PaperAuthor,
  type Pillar,
} from "../lib/types";

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const primarySourceEnum = pgEnum("primary_source", PRIMARY_SOURCES);
export const publicationStatusEnum = pgEnum("publication_status", PUBLICATION_STATUSES);
export const triageStatusEnum = pgEnum("triage_status", TRIAGE_STATUSES);
export const approachTypeEnum = pgEnum("approach_type", APPROACH_TYPES);
export const pipelineRunTypeEnum = pgEnum("pipeline_run_type", PIPELINE_RUN_TYPES);
export const pipelineRunStatusEnum = pgEnum("pipeline_run_status", PIPELINE_RUN_STATUSES);

// Every table enables row-level security with no policies, so Supabase's public API roles get no
// access. The app connects as the table owner, which bypasses RLS.

/** Canonical bibliographic record. Each paper is stored once, whichever feeds it appears in. */
export const papers = pgTable(
  "papers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Normalized: trimmed, lowercase, no https://doi.org/ prefix. */
    doi: text("doi").unique(),
    primarySource: primarySourceEnum("primary_source").notNull(),
    sourceId: text("source_id").notNull(),
    title: text("title").notNull(),
    abstract: text("abstract"),
    authors: jsonb("authors").$type<PaperAuthor[]>().notNull().default([]),
    journalOrServer: text("journal_or_server").notNull(),
    publishedAt: date("published_at").notNull(),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
    publicationStatus: publicationStatusEnum("publication_status").notNull(),
    publishedDoi: text("published_doi"),
    sourceUrl: text("source_url").notNull(),
    codeUrls: text("code_urls").array().notNull().default(sql`'{}'::text[]`),
    inDailyRadar: boolean("in_daily_radar").notNull().default(false),
    inKsaTracker: boolean("in_ksa_tracker").notNull().default(false),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(abstract, '')), 'B')`,
    ),
  },
  (table) => [
    unique("papers_primary_source_source_id_unique").on(table.primarySource, table.sourceId),
    index("papers_search_vector_idx").using("gin", table.searchVector),
    // Drizzle defaults to DESC NULLS LAST, which cannot serve a plain ORDER BY published_at DESC.
    index("papers_published_at_idx").on(table.publishedAt.desc().nullsFirst()),
    index("papers_in_daily_radar_idx").on(table.inDailyRadar),
    index("papers_in_ksa_tracker_idx").on(table.inKsaTracker),
  ],
).enableRLS();

/** Versioned AI output, kept apart from `papers` so prompts can be re-run without re-fetching. */
export const paperAnalyses = pgTable(
  "paper_analyses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paperId: uuid("paper_id")
      .notNull()
      .references(() => papers.id, { onDelete: "cascade" }),
    editionDate: date("edition_date"),
    triageStatus: triageStatusEnum("triage_status").notNull(),
    summaryWhatFound: text("summary_what_found"),
    summaryWhyMatters: text("summary_why_matters"),
    methodsAndTools: jsonb("methods_and_tools").$type<MethodsAndTools>(),
    approachType: approachTypeEnum("approach_type"),
    pillars: text("pillars").array().$type<Pillar[]>().notNull().default(sql`'{}'::text[]`),
    ksaRelevanceScore: smallint("ksa_relevance_score").notNull(),
    ksaRelevanceReason: text("ksa_relevance_reason"),
    modelUsed: text("model_used").notNull(),
    promptVersion: text("prompt_version").notNull(),
    analyzedAt: timestamp("analyzed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("paper_analyses_paper_id_prompt_version_unique").on(table.paperId, table.promptVersion),
    check(
      "paper_analyses_ksa_relevance_score_check",
      sql`${table.ksaRelevanceScore} >= 1 AND ${table.ksaRelevanceScore} <= 5`,
    ),
    index("paper_analyses_paper_id_idx").on(table.paperId),
    index("paper_analyses_edition_date_triage_status_idx").on(table.editionDate, table.triageStatus),
    index("paper_analyses_pillars_idx").using("gin", table.pillars),
  ],
).enableRLS();

/** Seeded reference table of tracked Saudi institutions. */
export const ksaInstitutions = pgTable("ksa_institutions", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  shortName: text("short_name").notNull(),
  fullName: text("full_name").notNull(),
  rorId: text("ror_id").notNull().unique(),
  openalexId: text("openalex_id").unique(),
}).enableRLS();

export const paperInstitutions = pgTable(
  "paper_institutions",
  {
    paperId: uuid("paper_id")
      .notNull()
      .references(() => papers.id, { onDelete: "cascade" }),
    institutionId: uuid("institution_id")
      .notNull()
      .references(() => ksaInstitutions.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.paperId, table.institutionId] }),
    index("paper_institutions_institution_id_idx").on(table.institutionId),
  ],
).enableRLS();

/** Operational health and token usage, one row per pipeline execution. */
export const pipelineRuns = pgTable(
  "pipeline_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runType: pipelineRunTypeEnum("run_type").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: pipelineRunStatusEnum("status").notNull(),
    fetchedCount: integer("fetched_count").notNull().default(0),
    newCount: integer("new_count").notNull().default(0),
    analyzedCount: integer("analyzed_count").notNull().default(0),
    selectedCount: integer("selected_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    errorSummary: jsonb("error_summary"),
  },
  (table) => [index("pipeline_runs_run_type_started_at_idx").on(table.runType, table.startedAt)],
).enableRLS();
