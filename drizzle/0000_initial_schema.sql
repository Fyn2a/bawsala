CREATE TYPE "public"."approach_type" AS ENUM('wet_lab', 'computational_ai', 'hybrid');--> statement-breakpoint
CREATE TYPE "public"."pipeline_run_status" AS ENUM('success', 'partial', 'failed');--> statement-breakpoint
CREATE TYPE "public"."pipeline_run_type" AS ENUM('daily_radar', 'ksa_tracker');--> statement-breakpoint
CREATE TYPE "public"."primary_source" AS ENUM('biorxiv', 'medrxiv', 'pubmed', 'arxiv', 'openalex');--> statement-breakpoint
CREATE TYPE "public"."publication_status" AS ENUM('preprint', 'peer_reviewed');--> statement-breakpoint
CREATE TYPE "public"."triage_status" AS ENUM('selected', 'rejected', 'ksa_only');--> statement-breakpoint
CREATE TABLE "ksa_institutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"short_name" text NOT NULL,
	"full_name" text NOT NULL,
	"ror_id" text NOT NULL,
	"openalex_id" text,
	CONSTRAINT "ksa_institutions_slug_unique" UNIQUE("slug"),
	CONSTRAINT "ksa_institutions_ror_id_unique" UNIQUE("ror_id"),
	CONSTRAINT "ksa_institutions_openalex_id_unique" UNIQUE("openalex_id")
);
--> statement-breakpoint
CREATE TABLE "paper_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paper_id" uuid NOT NULL,
	"edition_date" date,
	"triage_status" "triage_status" NOT NULL,
	"summary_what_found" text,
	"summary_why_matters" text,
	"methods_and_tools" jsonb,
	"approach_type" "approach_type",
	"pillars" text[] DEFAULT '{}'::text[] NOT NULL,
	"ksa_relevance_score" smallint NOT NULL,
	"ksa_relevance_reason" text,
	"model_used" text NOT NULL,
	"prompt_version" text NOT NULL,
	"analyzed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paper_analyses_paper_id_prompt_version_unique" UNIQUE("paper_id","prompt_version"),
	CONSTRAINT "paper_analyses_ksa_relevance_score_check" CHECK ("paper_analyses"."ksa_relevance_score" >= 1 AND "paper_analyses"."ksa_relevance_score" <= 5)
);
--> statement-breakpoint
CREATE TABLE "paper_institutions" (
	"paper_id" uuid NOT NULL,
	"institution_id" uuid NOT NULL,
	CONSTRAINT "paper_institutions_paper_id_institution_id_pk" PRIMARY KEY("paper_id","institution_id")
);
--> statement-breakpoint
CREATE TABLE "papers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doi" text,
	"primary_source" "primary_source" NOT NULL,
	"source_id" text NOT NULL,
	"title" text NOT NULL,
	"abstract" text,
	"authors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"journal_or_server" text NOT NULL,
	"published_at" date NOT NULL,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"publication_status" "publication_status" NOT NULL,
	"published_doi" text,
	"source_url" text NOT NULL,
	"code_urls" text[] DEFAULT '{}'::text[] NOT NULL,
	"in_daily_radar" boolean DEFAULT false NOT NULL,
	"in_ksa_tracker" boolean DEFAULT false NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(abstract, '')), 'B')) STORED,
	CONSTRAINT "papers_doi_unique" UNIQUE("doi"),
	CONSTRAINT "papers_primary_source_source_id_unique" UNIQUE("primary_source","source_id")
);
--> statement-breakpoint
CREATE TABLE "pipeline_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_type" "pipeline_run_type" NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" "pipeline_run_status" NOT NULL,
	"fetched_count" integer DEFAULT 0 NOT NULL,
	"new_count" integer DEFAULT 0 NOT NULL,
	"analyzed_count" integer DEFAULT 0 NOT NULL,
	"selected_count" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"error_summary" jsonb
);
--> statement-breakpoint
ALTER TABLE "paper_analyses" ADD CONSTRAINT "paper_analyses_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_institutions" ADD CONSTRAINT "paper_institutions_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_institutions" ADD CONSTRAINT "paper_institutions_institution_id_ksa_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."ksa_institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paper_analyses_paper_id_idx" ON "paper_analyses" USING btree ("paper_id");--> statement-breakpoint
CREATE INDEX "paper_analyses_edition_date_triage_status_idx" ON "paper_analyses" USING btree ("edition_date","triage_status");--> statement-breakpoint
CREATE INDEX "paper_analyses_pillars_idx" ON "paper_analyses" USING gin ("pillars");--> statement-breakpoint
CREATE INDEX "paper_institutions_institution_id_idx" ON "paper_institutions" USING btree ("institution_id");--> statement-breakpoint
CREATE INDEX "papers_search_vector_idx" ON "papers" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "papers_published_at_idx" ON "papers" USING btree ("published_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "papers_in_daily_radar_idx" ON "papers" USING btree ("in_daily_radar");--> statement-breakpoint
CREATE INDEX "papers_in_ksa_tracker_idx" ON "papers" USING btree ("in_ksa_tracker");--> statement-breakpoint
CREATE INDEX "pipeline_runs_run_type_started_at_idx" ON "pipeline_runs" USING btree ("run_type","started_at");