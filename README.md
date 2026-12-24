# Bawsala SA

An AI-curated life-science intelligence radar for Saudi Arabia and MENA.

**Status:** Milestone 4 (web UI). Scheduled runs and deployment come in the next milestone.

**Stack:** Next.js (App Router), TypeScript, Tailwind CSS, Drizzle ORM, Supabase PostgreSQL.

## Setup

Requires Node.js 22.13 or newer and a Supabase project.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the environment template:

   ```bash
   cp .env.example .env.local
   ```

   Then fill in `.env.local` with the connection strings from the **Connect** dialog in the Supabase dashboard:

   ```bash
   # Used by the app and db:seed. Transaction pooler, port 6543.
   DATABASE_URL=postgresql://postgres.PROJECT_REF:PASSWORD@POOLER_HOST:6543/postgres

   # Optional, used by db:migrate and db:push. Session pooler or direct connection, port 5432.
   # Omit it or leave it blank to fall back to DATABASE_URL.
   DIRECT_URL=postgresql://postgres.PROJECT_REF:PASSWORD@POOLER_HOST:5432/postgres
   ```

   Percent-encode special characters in the password (for example, `@` becomes `%40`).

   The API keys in `.env.example` are optional for a first run, but set `OPENALEX_API_KEY` for regular use.

3. Create the tables and load the four tracked institutions:

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

4. Start the app and check the database connection:

   ```bash
   npm run dev
   ```

   Open <http://localhost:3000/api/health>. A working setup returns:

   ```json
   { "status": "ok", "database": "connected", "institutions": 4 }
   ```

   If it returns a 503, the cause is in the dev server's terminal output.

## Scripts

| Script | Purpose |
| :--- | :--- |
| `npm run dev` / `build` / `start` | Run, build and serve the app |
| `npm run lint` / `typecheck` / `test` | ESLint, TypeScript and unit tests |
| `npm run db:generate` | Generate a migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:push` | Sync the schema without a migration file (throwaway databases only) |
| `npm run db:seed` | Insert or update the institutions; safe to re-run |
| `npm run pipeline:fetch` | Fetch, filter and store recent papers; safe to re-run |
| `npm run pipeline:analyze` | Run AI curation on stored papers; safe to re-run |
| `npm run pipeline:daily` | Fetch and then curate, as one logged run per feed |

Use either `db:migrate` or `db:push` on a given database, not both: `db:push` does not record migration history, so a later `db:migrate` fails on tables that already exist.

## Fetching papers

```bash
npm run pipeline:fetch -- --dry-run             # fetch and filter, write nothing
npm run pipeline:fetch                          # all sources
npm run pipeline:fetch -- --source=ksa --days=30
```

`--source` accepts `all`, `radar`, `ksa`, or one of `biorxiv`, `medrxiv`, `pubmed`, `arxiv`, `openalex`. By default the radar sources look back 2 days and OpenAlex 14. A full run takes about two minutes, mostly deliberate pauses between requests.

Each run is logged in `pipeline_runs`. If one source fails, the others are still stored, the run is marked `partial`, and `error_summary` says what went wrong. `fetched_count` is the number of records received before filtering.

## AI curation

Needs `GEMINI_API_KEY` in `.env.local`. `GEMINI_MODEL` is optional.

```bash
npm run pipeline:analyze -- --limit=20 --dry-run --inspect   # print sample briefs, write nothing
npm run pipeline:analyze                                     # both feeds
npm run pipeline:daily                                       # fetch, then analyze
```

A dry run still calls the model, so its tokens are billed.

On Gemini's free tier (15 requests per minute when last checked) a throttled request waits as long as the API asks, so a full run takes many minutes. Once the daily quota is spent, the run stops and is marked `partial` or `failed`; the next run continues where it stopped.

| `triage_status` | Meaning |
| :--- | :--- |
| `selected` | In the Daily Radar edition of `edition_date`, with a full brief |
| `ksa_only` | KSA Tracker paper that fits a pillar, with a full brief |
| `rejected` | Off topic, below the relevance cutoff of 3, or over the edition's caps |

- **Re-runs:** each paper is judged once per `PROMPT_VERSION` (`pipeline/ai/prompts.ts`). Bump it after changing a prompt, and papers are analyzed again without losing the old rows. Papers that failed have no row, so the next run retries them.
- **Both feeds:** a `ksa_only` paper that also reaches Daily Radar competes for the edition again each day until it is picked or is more than 7 days old. A paper by a KSA author that the radar rejected although it fits a pillar is judged once more for the KSA Tracker. `pipeline:daily` fetches both feeds before analyzing, so that the radar knows which papers have a KSA author.
- **Grounding:** methods and tools that the title and abstract do not name are removed before storing, and logged as `[grounding]`.
- **Past editions:** `--edition` with an earlier date only considers papers from the 7 days up to that date.
- **Run log:** in `pipeline_runs`, `analyzed_count` is the number of papers that got a verdict and `selected_count` the number that got a full brief, in both feeds.

## Row-level security

Every table has RLS enabled with no policies, so Supabase's public Data API roles (`anon`, `authenticated`) cannot read or write rows. The app is unaffected because it connects as the table owner. Add `.enableRLS()` to every new table in `src/db/schema.ts`.

## Layout

| Path | Contents |
| :--- | :--- |
| `src/lib/vocabulary.ts` | Shared domain constants, safe to import in browser code |
| `src/lib/types.ts` | Zod schemas and types for those constants |
| `src/db/` | Drizzle schema, client, seed script and seed data |
| `drizzle/` | Generated SQL migrations |
| `pipeline/fetchers/` | One client per upstream source |
| `pipeline/filter.ts`, `keywords.ts` | Stage 1 filter for Daily Radar candidates |
| `pipeline/merge.ts`, `loader.ts` | Deduplication rules and the database writes that apply them |
| `pipeline/enrich/` | Europe PMC code-link lookup |
| `pipeline/ai/` | Gemini client, prompts, schemas, ranking and the curation workflow |
| `pipeline/run-*.ts` | Command-line entry points; `run-steps.ts` holds what they share |
| `src/app/` | Pages (`/`, `/papers/[id]`, `/ksa-tracker`), global styles, fonts and `/api/health` |
| `src/components/` | Shared UI components |
| `src/lib/queries.ts` | Read-only database queries behind the pages |
| `src/lib/search-params.ts` | URL parameter parsing, link building and display formatting |
| `src/proxy.ts` | Returns a 404 for malformed paper IDs |
| `docs/` | Planning specs (these use the earlier working name, BioPulse KSA) |
