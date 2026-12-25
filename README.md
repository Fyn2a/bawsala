# Bawsala SA

An AI-curated life-science intelligence radar for Saudi Arabia and MENA.

**Status:** Milestone 5 (automated daily pipeline, ready to deploy).

**Stack:** Next.js (App Router), TypeScript, Tailwind CSS, Drizzle ORM, Supabase PostgreSQL.

## Setup

Requires Node.js 22 (22.13 or newer) and a Supabase project.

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

   The API keys in `.env.example` are optional for a first run, but the KSA Tracker needs `OPENALEX_API_KEY`: without a key, OpenAlex refuses (HTTP 401) to send more than the first 100 results.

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

## Deployment & Operations

The site runs on Vercel and only reads the database. GitHub Actions runs the pipeline, which writes to it. Run `db:migrate` and `db:seed` (see [Setup](#setup)) on the production database before either one.

### Vercel

1. Import the repository in Vercel and keep the detected Next.js settings.
2. Leave the Node.js version alone: `engines.node` in `package.json` selects 22.x and overrides the project setting.
3. Add the environment variable `DATABASE_URL`: the Supabase **transaction pooler** string, port `6543`. The site needs no other variable.
4. Deploy, then check:
   - [ ] `/api/health` returns `"status": "ok"` and 4 institutions
   - [ ] `/` shows the latest edition
   - [ ] `/ksa-tracker` lists papers, and its filters work
   - [ ] `/papers/<id>`, opened from a card, shows the full brief

The build does not need `DATABASE_URL`, so a missing or wrong value only shows up in these checks.

### GitHub Actions

`ci.yml` checks types, lint, tests and the build on every pull request and push to `master`. It uses no secrets.

`daily-pipeline.yml` runs `pipeline:daily` at 03:30 UTC (06:30 in Riyadh). GitHub may start scheduled runs late, and runs them only from the default branch. Add these under **Settings → Secrets and variables → Actions → Repository secrets**:

| Secret | Required | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | Yes | Same transaction pooler string as on Vercel |
| `GEMINI_API_KEY` | Yes | AI curation |
| `GEMINI_MODEL` | No | Replaces the default model. GitHub shows its value as `***` in logs |
| `OPENALEX_API_KEY` | For the KSA Tracker | Free key. Without it, `ksa_tracker` fetching fails with HTTP 401 whenever there are more than 100 results |
| `NCBI_API_KEY` | No | Higher PubMed rate limit |
| `NCBI_EMAIL` | No | Contact address for NCBI |

**Run or backfill by hand:** open **Actions → Daily Pipeline → Run workflow**. To backfill a Daily Radar edition, set `source` to `radar`, `edition` to the missed date and `days` high enough to reach back to it: for an edition 5 days ago, use at least `7`. The KSA Tracker has no editions; its normal run already looks back 14 days. A dry run writes nothing but still uses Gemini quota.

**Results:** each run's page has a summary with counts, tokens and errors per feed.

| Status | Workflow | What to do |
| :--- | :--- | :--- |
| `success` | Passes | Nothing |
| `partial` | Passes, with a warning | Usually nothing. Papers without a verdict are retried by the next run while they are recent enough; to continue sooner, run the workflow again |
| `failed` | Fails, and GitHub sends an email | Read the summary, fix the cause and run the workflow again |

- **Who gets the email:** for scheduled runs, the person who last edited the cron line; for manual runs, the person who started it. Actions notifications must be on in their GitHub settings.
- **Time limit:** a run is stopped after 45 minutes. Its unfinished `pipeline_runs` rows stay `running`; run the workflow again to continue.
- **Inactivity:** in a public repository, GitHub turns the schedule off after 60 days without repository activity. Turn it back on from the Actions tab.

### 5-day beta soak

Before inviting beta users in Saudi Arabia, let the schedule run for five days in a row. Check each day:

- [ ] The run started by itself and finished well within 45 minutes
- [ ] Both feeds are `success`, or `partial` for a known, temporary reason
- [ ] Fetched is above zero for both feeds, and the radar has briefs
- [ ] Token counts are steady from day to day, and there is no `gemini_quota` error
- [ ] The same error does not come back day after day
- [ ] `/` shows today's edition, and two or three briefs match their abstracts

This query shows the same data in the Supabase SQL editor. No row should stay `running` for more than 45 minutes.

```sql
select run_type, status, started_at, finished_at - started_at as duration,
       fetched_count, new_count, analyzed_count, selected_count,
       input_tokens, output_tokens, error_summary
from pipeline_runs
where started_at > now() - interval '5 days'
order by started_at desc;
```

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
| `pipeline/summary.ts` | Console, GitHub summary and warning text for the daily run |
| `.github/workflows/` | CI and the scheduled daily pipeline |
| `src/app/` | Pages (`/`, `/papers/[id]`, `/ksa-tracker`), global styles, fonts and `/api/health` |
| `src/components/` | Shared UI components |
| `src/lib/queries.ts` | Read-only database queries behind the pages |
| `src/lib/search-params.ts` | URL parameter parsing, link building and display formatting |
| `src/proxy.ts` | Returns a 404 for malformed paper IDs |
| `docs/` | Planning specs (these use the earlier working name, BioPulse KSA) |
