# Bawsala Bio

An AI-curated life-science intelligence radar for Saudi Arabia and MENA.

**Status:** Milestone 2 (data ingestion and deduplication). AI curation and the full UI come in later milestones.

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

Use either `db:migrate` or `db:push` on a given database, not both: `db:push` does not record migration history, so a later `db:migrate` fails on tables that already exist.

## Fetching papers

```bash
npm run pipeline:fetch -- --dry-run             # fetch and filter, write nothing
npm run pipeline:fetch                          # all sources
npm run pipeline:fetch -- --source=ksa --days=30
```

`--source` accepts `all`, `radar`, `ksa`, or one of `biorxiv`, `medrxiv`, `pubmed`, `arxiv`, `openalex`. By default the radar sources look back 2 days and OpenAlex 14. A full run takes about two minutes, mostly deliberate pauses between requests.

Each run is logged in `pipeline_runs`. If one source fails, the others are still stored, the run is marked `partial`, and `error_summary` says what went wrong. `fetched_count` is the number of records received before filtering.

## Row-level security

Every table has RLS enabled with no policies, so Supabase's public Data API roles (`anon`, `authenticated`) cannot read or write rows. The app is unaffected because it connects as the table owner. Add `.enableRLS()` to every new table in `src/db/schema.ts`.

## Layout

| Path | Contents |
| :--- | :--- |
| `src/lib/types.ts` | Shared domain constants, Zod schemas and types |
| `src/db/` | Drizzle schema, client, seed script and seed data |
| `drizzle/` | Generated SQL migrations |
| `pipeline/fetchers/` | One client per upstream source |
| `pipeline/filter.ts`, `keywords.ts` | Stage 1 filter for Daily Radar candidates |
| `pipeline/merge.ts`, `loader.ts` | Deduplication rules and the database writes that apply them |
| `pipeline/enrich/` | Europe PMC code-link lookup, used from Milestone 3 |
| `src/app/` | Landing page and `/api/health` |
| `docs/` | Planning specs (these use the earlier working name, BioPulse KSA) |
