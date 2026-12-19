# Database Schema & Data Sources Specification

- **Project:** Bawsala Bio (`bawsala-bio`, formerly BioPulse KSA)
- **Phase:** Milestone 1 Implemented (Component Spec 1 — Synced with `src/db/schema.ts` & Drizzle migrations `0000`–`0001`)
- **Target Scope:** v1 MVP (English-only; SNIH funding tracker removed from scope)
- **Stack:** All-TypeScript — Next.js (App Router) + Tailwind CSS + Supabase PostgreSQL + Drizzle ORM + GitHub Actions Cron *(Python reserved only when strictly necessary)*
- **AI Model:** `gemini-3.5-flash-lite` *(configurable via environment variable)*

---

## 1. Architectural Principles

1. **Decoupled Batch-to-Read Architecture:** Daily GitHub Actions cron jobs ingest, deduplicate, and curate papers into PostgreSQL. Next.js Server Components read directly from Postgres—user page loads never trigger live calls to upstream scientific APIs or LLMs.
2. **Separation of Raw Truth vs. AI Intelligence:** Keep `papers` (immutable/raw bibliographic metadata) strictly separate from `paper_analyses` (AI outputs + `prompt_version` + `model_used`). This allows refining prompts or the KSA relevance rubric and re-running analyses without re-fetching upstream records.
3. **Edition-Oriented Design:** Structure Daily Radar selections around `edition_date` so Phase 2 features (daily/weekly email digest or RSS feed) plug directly into existing tables.
4. **Canonical Multi-Feed Storage:** Every paper is stored **once** in `papers`, even if it appears in both Daily Radar (bioRxiv/medRxiv/PubMed/arXiv) and the KSA Research Tracker (OpenAlex).

---

## 2. Repository Paths (Database Layer)

| Path | Purpose |
| :--- | :--- |
| `src/lib/types.ts` | Shared domain vocabulary tuples, Zod validation schemas, and TypeScript types (single source of truth for Drizzle enums and runtime checks) |
| `src/db/schema.ts` | Drizzle ORM PostgreSQL schema (5 core tables, 6 enums, constraints, indexes, and RLS enabled on every table) |
| `src/db/client.ts` | PostgreSQL connection client (`postgres` with `{ prepare: false }` for Supabase transaction pooler, HMR singleton in dev, and `closeDb()` for CLI scripts) |
| `src/db/load-env.ts` | Environment loader (`.env.local`, `.env`) for CLI entry points (`drizzle.config.ts`, `src/db/seed.ts`) |
| `src/db/seed.ts` | Idempotent CLI seed script (`npm run db:seed`) upserting `ksa_institutions` while preserving existing non-null `openalex_id` values |
| `src/db/seed-data/institutions.json` | Seed file with verified ROR IDs (`openalexId: null` initially) for KAUST, KFSH&RC, KSU, and KAIMRC |
| `drizzle.config.ts` | Drizzle Kit configuration (`DIRECT_URL ?? DATABASE_URL`, migrations output to `./drizzle`) |
| `drizzle/0000_initial_schema.sql` | Initial DDL migration creating the 6 enums, 5 tables, constraints, and indexes |
| `drizzle/0001_enable_rls_and_running_status.sql` | Migration adding `'running'` to `pipeline_run_status` and enabling Row-Level Security on all 5 tables |

*(Note: `funding_opportunities` table and `funding.json` are excluded following removal of SNIH from scope.)*

---

## 3. Data Sources & Ingestion Rules

| Feed | Source | Query Strategy | Verified Technical Constraints & Handling |
| :--- | :--- | :--- | :--- |
| **Daily Radar** | **bioRxiv & medRxiv** | Fetch rolling 48h window (`YYYY-MM-DD/YYYY-MM-DD`) from `api.biorxiv.org` and `api.medrxiv.org`; filter locally by pillar keywords. | 48h window avoids missing late-indexed posts across time zones. No API key required; paginates at 30 records/call; enforce ~0.5–1s delay between calls. Abstracts only (no full text). |
| **Daily Radar** | **PubMed** | Targeted Boolean/MeSH queries per pillar (Genomics, Biomanufacturing, Vaccines, Desert AgBio) using `esearch` + `efetch`. | Use free NCBI API key (10 req/s vs. 3 req/s keyless). Exclude non-research noise (`NOT (Letter[pt] OR Editorial[pt] OR Comment[pt] OR "Case Reports"[pt] OR "Abstract Supplement"[ti])`). |
| **Daily Radar** | **arXiv** | Query `cat:q-bio.*` **plus** `(cat:cs.LG OR cat:cs.AI)` combined with bio terms (`protein`, `genomic`, `drug discovery`, `single-cell`, `mRNA`, `biologics`, etc.). | No API key required. Enforce strict **≥ 3-second delay** between API calls. Filter by `submittedDate` for the rolling 48h window. |
| **KSA Tracker** | **OpenAlex** | Single pipe-delimited query by verified **ROR IDs** + **domain filter** (`type:article\|preprint`, `primary_topic.domain.id:1\|4`, where `1` = Life Sciences, `4` = Health Sciences). | Use free OpenAlex API key ($1.00/day free credit). Reconstruct plain abstracts from `abstract_inverted_index`; handle `null` abstracts cleanly. |
| **Enrichment (v1)** | **Europe PMC** | Lightweight lookup by DOI for top ~8–12 selected daily papers (and qualifying KSA papers) when abstract regex finds no code URL. | Free REST API, no key required. Checks parsed `DATA_AVAILABILITY` / OA full-text XML to recover GitHub, GitLab, HuggingFace, or Zenodo links. |

---

## 4. Verified KSA Institutional Identifiers (`ksa_institutions`)

| Slug | Short Name | Full Name | Verified ROR ID | OpenAlex Institution ID |
| :--- | :--- | :--- | :--- | :--- |
| `kaust` | KAUST | King Abdullah University of Science and Technology | `https://ror.org/01q3tbs38` | Resolve & store via `/institutions/ror:...` during M2 |
| `kfshrc` | KFSH&RC | King Faisal Specialist Hospital and Research Centre | `https://ror.org/05n0wgt02` | Resolve & store via `/institutions/ror:...` during M2 |
| `ksu` | KSU | King Saud University | `https://ror.org/02f81g417` | Resolve & store via `/institutions/ror:...` during M2 |
| `kaimrc` | KAIMRC | King Abdullah International Medical Research Center | `https://ror.org/009p8zv69` | Resolve & store via `/institutions/ror:...` during M2 |

---

## 5. Data Quality Pitfalls & Canonical Deduplication

1. **Multi-Disciplinary University Noise (KAUST & KSU):**
   - Querying OpenAlex without domain filters returns ~70–80% non-biology output (petroleum, solar, civil engineering, humanities).
   - Always filter OpenAlex by `type:article|preprint` and `primary_topic.domain.id:1|4`.
   - Use Stage 2 `gemini-3.5-flash-lite` triage (plus deterministic case-report/editorial rules) to separate **Biotech Pillar** papers (which receive full AI briefs) from **General Life & Health Sciences** papers (retained for optional browsing without cluttering the default biotech view).
2. **OpenAlex Inverted-Index & Missing Abstracts:**
   - Reconstruct `abstract` deterministically from `abstract_inverted_index` (`Record<string, number[]>`).
   - When paywalled journals return `abstract_inverted_index: null`, store `abstract: null` and display bibliographic metadata cleanly in the KSA Tracker without generating an AI summary.
3. **Cross-Source Deduplication & Preprint Lifecycle:**
   - **Primary dedup key:** Normalized `doi` (trimmed, lowercased, stripped of `https://doi.org/` / `http://dx.doi.org/`).
   - **Fallback dedup key:** Unique composite `(primary_source, source_id)` plus normalized-title similarity check for records lacking a DOI.
   - **Cross-feed merge:** If OpenAlex fetches a paper already ingested from bioRxiv/medRxiv/PubMed/arXiv, update `in_ksa_tracker = true` and insert links into `paper_institutions` rather than creating a duplicate row.
   - **Preprint-to-journal tracking:** Explicitly store `publication_status` (`preprint` | `peer_reviewed`) and optional `published_doi` to link a preprint to its published journal version.

---

## 6. PostgreSQL Schema Specification (5 Core Tables)

### PostgreSQL Enums (`public`)

All 6 enums derive from the shared constant tuples in `src/lib/types.ts`:

| Enum | Values |
| :--- | :--- |
| `primary_source` | `'biorxiv' \| 'medrxiv' \| 'pubmed' \| 'arxiv' \| 'openalex'` |
| `publication_status` | `'preprint' \| 'peer_reviewed'` |
| `triage_status` | `'selected' \| 'rejected' \| 'ksa_only'` |
| `approach_type` | `'wet_lab' \| 'computational_ai' \| 'hybrid'` |
| `pipeline_run_type` | `'daily_radar' \| 'ksa_tracker'` |
| `pipeline_run_status` | `'running' \| 'success' \| 'partial' \| 'failed'` |

### Row-Level Security (RLS)

- Every table (`papers`, `paper_analyses`, `ksa_institutions`, `paper_institutions`, `pipeline_runs`) enables Row-Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY` / `.enableRLS()` in Drizzle) with **no public policies**.
- This blocks read/write access via Supabase's public Data API roles (`anon`, `authenticated`), while Next.js and CLI scripts connect as the table owner via `DATABASE_URL` / `DIRECT_URL` and bypass RLS.
- Any future table added to `src/db/schema.ts` must also call `.enableRLS()`.

### Table 1: `papers` (Canonical Bibliographic Truth)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key, `NOT NULL`, `DEFAULT gen_random_uuid()` (`defaultRandom()`) |
| `doi` | `text` | Unique (`papers_doi_unique`), nullable — normalized DOI |
| `primary_source` | `primary_source` | `NOT NULL` — `'biorxiv' \| 'medrxiv' \| 'pubmed' \| 'arxiv' \| 'openalex'` |
| `source_id` | `text` | `NOT NULL` — e.g., PMID, arXiv ID, OpenAlex `W...` ID; unique with `primary_source` (`papers_primary_source_source_id_unique`) |
| `title` | `text` | `NOT NULL` |
| `abstract` | `text` | Nullable (e.g., paywalled OpenAlex works) |
| `authors` | `jsonb` | `NOT NULL`, `DEFAULT '[]'::jsonb` — `Array<{ name: string; affiliation?: string }>` (capped e.g. first 10 + *et al.* indicator) |
| `journal_or_server` | `text` | `NOT NULL` — e.g., `"bioRxiv"`, `"Nature Biotechnology"` |
| `published_at` | `date` | `NOT NULL` |
| `ingested_at` | `timestamptz` | `NOT NULL`, `DEFAULT now()` |
| `publication_status` | `publication_status` | `NOT NULL` — `'preprint' \| 'peer_reviewed'` |
| `published_doi` | `text` | Nullable — links a preprint to its published journal DOI |
| `source_url` | `text` | `NOT NULL` — canonical landing URL |
| `code_urls` | `text[]` | `NOT NULL`, `DEFAULT '{}'::text[]` — deterministically extracted GitHub/GitLab/HuggingFace/Zenodo URLs |
| `in_daily_radar` | `boolean` | `NOT NULL`, `DEFAULT false` — true if ingested/selected for Daily Radar |
| `in_ksa_tracker` | `boolean` | `NOT NULL`, `DEFAULT false` — true if linked to ≥1 tracked KSA institution |
| `search_vector` | `tsvector` | Generated stored column: `setweight(to_tsvector('english', coalesce(title, '')), 'A') \|\| setweight(to_tsvector('english', coalesce(abstract, '')), 'B')` |

### Table 2: `paper_analyses` (Versioned AI Intelligence Output)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key, `NOT NULL`, `DEFAULT gen_random_uuid()` (`defaultRandom()`) |
| `paper_id` | `uuid` | `NOT NULL`, FK → `papers.id` (`ON DELETE CASCADE`) |
| `edition_date` | `date` | Nullable — Daily Radar edition date that featured the paper |
| `triage_status` | `triage_status` | `NOT NULL` — `'selected' \| 'rejected' \| 'ksa_only'` |
| `summary_what_found` | `text` | Nullable (null for rejected rows; 2–3 crisp sentences for selected/ksa_only) |
| `summary_why_matters` | `text` | Nullable (null for rejected rows; 1–2 sentences on scientific/translational impact) |
| `methods_and_tools` | `jsonb` | Nullable — `{ experimental_methods: string[]; ai_models_tools: string[]; stated_in_abstract: boolean }` |
| `approach_type` | `approach_type` | Nullable — `'wet_lab' \| 'computational_ai' \| 'hybrid'` |
| `pillars` | `text[]` | `NOT NULL`, `DEFAULT '{}'::text[]` — subset of `['genomics', 'biomanufacturing', 'vaccines', 'desert_agbio']` (1–2 primary pillars) |
| `ksa_relevance_score` | `smallint` | `NOT NULL`, `CHECK (ksa_relevance_score >= 1 AND ksa_relevance_score <= 5)` (`paper_analyses_ksa_relevance_score_check`) |
| `ksa_relevance_reason` | `text` | Nullable — concrete KSA/MENA tie-in (zero generic Vision 2030 boilerplate) |
| `model_used` | `text` | `NOT NULL` — e.g., `'gemini-3.5-flash-lite'` |
| `prompt_version` | `text` | `NOT NULL` — e.g., `'v1.0'` |
| `analyzed_at` | `timestamptz` | `NOT NULL`, `DEFAULT now()` |
| *Constraint* | *Composite Unique* | `UNIQUE (paper_id, prompt_version)` (`paper_analyses_paper_id_prompt_version_unique`) — prevents duplicate analyses per prompt version |

### Table 3: `ksa_institutions` (Seeded Reference Table)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key, `NOT NULL`, `DEFAULT gen_random_uuid()` (`defaultRandom()`) |
| `slug` | `text` | Unique (`ksa_institutions_slug_unique`), `NOT NULL` (`'kaust' \| 'kfshrc' \| 'ksu' \| 'kaimrc'`) |
| `short_name` | `text` | `NOT NULL` (`'KAUST'`, `'KFSH&RC'`, `'KSU'`, `'KAIMRC'`) |
| `full_name` | `text` | `NOT NULL` |
| `ror_id` | `text` | Unique (`ksa_institutions_ror_id_unique`), `NOT NULL` |
| `openalex_id` | `text` | Unique (`ksa_institutions_openalex_id_unique`), nullable (populated/verified against OpenAlex `/institutions`) |

### Table 4: `paper_institutions` (Many-to-Many Join — Surfaces KSA Collaborations)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `paper_id` | `uuid` | `NOT NULL`, FK → `papers.id` (`ON DELETE CASCADE`) |
| `institution_id` | `uuid` | `NOT NULL`, FK → `ksa_institutions.id` (`ON DELETE CASCADE`) |
| *Constraint* | *Composite PK* | `PRIMARY KEY (paper_id, institution_id)` (`paper_institutions_paper_id_institution_id_pk`) |

### Table 5: `pipeline_runs` (Operational Health & Cost Logging)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key, `NOT NULL`, `DEFAULT gen_random_uuid()` (`defaultRandom()`) |
| `run_type` | `pipeline_run_type` | `NOT NULL` — `'daily_radar' \| 'ksa_tracker'` |
| `started_at` | `timestamptz` | `NOT NULL`, `DEFAULT now()` |
| `finished_at` | `timestamptz` | Nullable until completion |
| `status` | `pipeline_run_status` | `NOT NULL` — `'running' \| 'success' \| 'partial' \| 'failed'` (inserted as `'running'` on start, updated on finish) |
| `fetched_count` | `integer` | `NOT NULL`, `DEFAULT 0` |
| `new_count` | `integer` | `NOT NULL`, `DEFAULT 0` |
| `analyzed_count` | `integer` | `NOT NULL`, `DEFAULT 0` |
| `selected_count` | `integer` | `NOT NULL`, `DEFAULT 0` |
| `input_tokens` | `integer` | `NOT NULL`, `DEFAULT 0` — tracks Gemini input usage |
| `output_tokens` | `integer` | `NOT NULL`, `DEFAULT 0` — tracks Gemini output usage |
| `error_summary` | `jsonb` | Nullable — structured error details per source/paper |

### Indexes & Full-Text Search

| Table | Index Name | Method & Columns | Purpose |
| :--- | :--- | :--- | :--- |
| `papers` | `papers_search_vector_idx` | `GIN (search_vector)` | Built-in English full-text search on weighted `title` (`A`) + `abstract` (`B`); zero external search service required for v1 (Supabase Postgres also preserves `pgvector` compatibility for future semantic search) |
| `papers` | `papers_published_at_idx` | `BTREE (published_at DESC NULLS FIRST)` | Serves `ORDER BY published_at DESC` directly (explicit `NULLS FIRST` overrides Drizzle's default `DESC NULLS LAST`) |
| `papers` | `papers_in_daily_radar_idx` | `BTREE (in_daily_radar)` | Feed filtering for Daily Radar |
| `papers` | `papers_in_ksa_tracker_idx` | `BTREE (in_ksa_tracker)` | Feed filtering for KSA Tracker |
| `paper_analyses` | `paper_analyses_paper_id_idx` | `BTREE (paper_id)` | Join / lookup of analyses by paper |
| `paper_analyses` | `paper_analyses_edition_date_triage_status_idx` | `BTREE (edition_date, triage_status)` | Daily Radar edition + triage filtering |
| `paper_analyses` | `paper_analyses_pillars_idx` | `GIN (pillars)` | Array containment queries by biotech pillar |
| `paper_institutions` | `paper_institutions_institution_id_idx` | `BTREE (institution_id)` | Reverse lookup of papers by KSA institution |
| `pipeline_runs` | `pipeline_runs_run_type_started_at_idx` | `BTREE (run_type, started_at)` | Latest pipeline run lookup and operational history per run type |

---

## 7. Database Connection & Migrations (Resolved in Milestone 1)

- **Supabase PostgreSQL from Day One:** Milestone 1 connects directly to Supabase PostgreSQL using `drizzle-orm/postgres-js` (`postgres` driver).
- **Connection Strings (`.env.local`):**
  - `DATABASE_URL`: Supabase **transaction pooler** (port `6543`), used by Next.js runtime and `npm run db:seed`. Configured with `{ prepare: false }` because Supabase's transaction pooler does not support prepared statements.
  - `DIRECT_URL` *(optional)*: Supabase **session pooler or direct connection** (port `5432`), used by Drizzle Kit (`db:migrate` / `db:push`). Falls back to `DATABASE_URL` when omitted.
- **Migration & Seed Commands:**
  - `npm run db:generate` — generate SQL migration files in `drizzle/` from `src/db/schema.ts`.
  - `npm run db:migrate` — apply pending migrations (do not mix `db:push` and `db:migrate` on the same database).
  - `npm run db:seed` — idempotently seed `ksa_institutions` from `src/db/seed-data/institutions.json`.
