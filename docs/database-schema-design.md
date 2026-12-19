# Database Schema & Data Sources Specification

- **Project:** BioPulse KSA (`bawsala-bio`)
- **Phase:** Planning (Component Spec 1 — Locked)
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

## 2. Planned Repository Paths (Database Layer)

| Path | Purpose |
| :--- | :--- |
| `src/db/schema.ts` | Drizzle ORM PostgreSQL schema (5 core tables) |
| `src/db/client.ts` | PostgreSQL connection client (`DATABASE_URL`) |
| `src/db/seed-data/institutions.json` | Seed file with verified ROR / OpenAlex IDs for KAUST, KFSH&RC, KSU, and KAIMRC |

*(Note: `funding_opportunities` table and `funding.json` are excluded following removal of SNIH from scope.)*

---

## 3. Data Sources & Ingestion Rules

| Feed | Source | Query Strategy | Verified Technical Constraints & Handling |
| :--- | :--- | :--- | :--- |
| **Daily Radar** | **bioRxiv & medRxiv** | Fetch rolling 48h window (`YYYY-MM-DD/YYYY-MM-DD`) from `api.biorxiv.org` and `api.medrxiv.org`; filter locally by relevant categories + pillar keywords. | 48h window avoids missing late-indexed posts across time zones. No API key required; paginates at 30 records/call; enforce ~0.5–1s delay between calls. Abstracts only (no full text). |
| **Daily Radar** | **PubMed** | Targeted Boolean/MeSH queries per pillar (Genomics, Biomanufacturing, Vaccines, Desert AgBio) using `esearch` + `efetch`. | Use free NCBI API key (10 req/s vs. 3 req/s keyless). Exclude non-research noise (`NOT (Letter[pt] OR Editorial[pt] OR Comment[pt] OR "Case Reports"[pt])`). |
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

### Table 1: `papers` (Canonical Bibliographic Truth)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key (`defaultRandom()`) |
| `doi` | `text` | Unique, nullable — normalized DOI |
| `primary_source` | `enum` | `'biorxiv' \| 'medrxiv' \| 'pubmed' \| 'arxiv' \| 'openalex'` |
| `source_id` | `text` | Not null — e.g., PMID, arXiv ID, OpenAlex `W...` ID; unique with `primary_source` |
| `title` | `text` | Not null |
| `abstract` | `text` | Nullable (e.g., paywalled OpenAlex works) |
| `authors` | `jsonb` | `Array<{ name: string; affiliation?: string }>` (capped e.g. first 10 + *et al.* indicator) |
| `journal_or_server` | `text` | Not null — e.g., `"bioRxiv"`, `"Nature Biotechnology"` |
| `published_at` | `date` | Not null |
| `ingested_at` | `timestamptz` | Not null, default `now()` |
| `publication_status` | `enum` | `'preprint' \| 'peer_reviewed'`, not null |
| `published_doi` | `text` | Nullable — links a preprint to its published journal DOI |
| `source_url` | `text` | Not null — canonical landing URL |
| `code_urls` | `text[]` | Default `'{}'` — deterministically extracted GitHub/GitLab/HuggingFace/Zenodo URLs |
| `in_daily_radar` | `boolean` | Default `false` — true if ingested/selected for Daily Radar |
| `in_ksa_tracker` | `boolean` | Default `false` — true if linked to ≥1 tracked KSA institution |
| `search_vector` | `tsvector` | Generated stored column on `title` + `abstract` (weighted `A` / `B`) with GIN index |

### Table 2: `paper_analyses` (Versioned AI Intelligence Output)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key (`defaultRandom()`) |
| `paper_id` | `uuid` | Foreign key → `papers.id` (`ON DELETE CASCADE`) |
| `edition_date` | `date` | Nullable — Daily Radar edition date that featured the paper |
| `triage_status` | `enum` | `'selected' \| 'rejected' \| 'ksa_only'`, not null |
| `summary_what_found` | `text` | Nullable for rejected rows; 2–3 crisp sentences for selected/ksa_only |
| `summary_why_matters` | `text` | Nullable for rejected rows; 1–2 sentences on scientific/translational impact |
| `methods_and_tools` | `jsonb` | `{ experimental_methods: string[]; ai_models_tools: string[]; stated_in_abstract: boolean }` |
| `approach_type` | `enum` | `'wet_lab' \| 'computational_ai' \| 'hybrid'` |
| `pillars` | `text[]` | Subset of `['genomics', 'biomanufacturing', 'vaccines', 'desert_agbio']` (1–2 primary pillars) |
| `ksa_relevance_score` | `smallint` | Check constraint `1 <= score <= 5` |
| `ksa_relevance_reason` | `text` | Concrete KSA/MENA tie-in (zero generic Vision 2030 boilerplate) |
| `model_used` | `text` | Not null — e.g., `'gemini-3.5-flash-lite'` |
| `prompt_version` | `text` | Not null — e.g., `'v1.0'` |
| `analyzed_at` | `timestamptz` | Not null, default `now()` |

### Table 3: `ksa_institutions` (Seeded Reference Table)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key (`defaultRandom()`) |
| `slug` | `text` | Unique, not null (`'kaust' \| 'kfshrc' \| 'ksu' \| 'kaimrc'`) |
| `short_name` | `text` | Not null (`'KAUST'`, `'KFSH&RC'`, `'KSU'`, `'KAIMRC'`) |
| `full_name` | `text` | Not null |
| `ror_id` | `text` | Unique, not null |
| `openalex_id` | `text` | Unique, nullable (populated/verified against OpenAlex `/institutions`) |

### Table 4: `paper_institutions` (Many-to-Many Join — Surfaces KSA Collaborations)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `paper_id` | `uuid` | Foreign key → `papers.id` (`ON DELETE CASCADE`) |
| `institution_id` | `uuid` | Foreign key → `ksa_institutions.id` (`ON DELETE CASCADE`) |
| *Constraint* | *Composite PK* | `PRIMARY KEY (paper_id, institution_id)` |

### Table 5: `pipeline_runs` (Operational Health & Cost Logging)

| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `uuid` | Primary key (`defaultRandom()`) |
| `run_type` | `enum` | `'daily_radar' \| 'ksa_tracker'`, not null |
| `started_at` | `timestamptz` | Not null, default `now()` |
| `finished_at` | `timestamptz` | Nullable until completion |
| `status` | `enum` | `'success' \| 'partial' \| 'failed'`, not null |
| `fetched_count` | `integer` | Default `0` |
| `new_count` | `integer` | Default `0` |
| `analyzed_count` | `integer` | Default `0` |
| `selected_count` | `integer` | Default `0` |
| `input_tokens` | `integer` | Default `0` — tracks Gemini input usage |
| `output_tokens` | `integer` | Default `0` — tracks Gemini output usage |
| `error_summary` | `jsonb` | Nullable — structured error details per source/paper |

### Indexing & Search Notes
- **Full-Text Search:** Postgres generated `tsvector` column + `GIN` index on `papers(title, abstract)` — zero external search service required for v1. Supabase Postgres also preserves `pgvector` compatibility for future semantic search.
- **Query Indexes:** B-tree indexes on `papers(published_at DESC)`, `papers(in_daily_radar)`, `papers(in_ksa_tracker)`, `paper_analyses(paper_id)`, `paper_analyses(edition_date DESC, triage_status)`, and `GIN` index on `paper_analyses(pillars)`.

---

## 7. Open Decision Carried Forward

- **Database Connection for Milestone 1:** Drizzle + `postgres` uses a standard `DATABASE_URL` that works identically with both **Supabase** and local PostgreSQL. Confirm whether Milestone 1 should connect directly to a Supabase instance from day one.
