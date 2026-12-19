# Bawsala Bio

An AI-curated life-science intelligence radar for Saudi Arabia and MENA.

**Status:** Milestone 1 (foundation and database layer). Ingestion, AI curation and the full UI come in later milestones.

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

Use either `db:migrate` or `db:push` on a given database, not both: `db:push` does not record migration history, so a later `db:migrate` fails on tables that already exist.

## Row-level security

Every table has RLS enabled with no policies, so Supabase's public Data API roles (`anon`, `authenticated`) cannot read or write rows. The app is unaffected because it connects as the table owner. Add `.enableRLS()` to every new table in `src/db/schema.ts`.

## Layout

| Path | Contents |
| :--- | :--- |
| `src/lib/types.ts` | Shared domain constants, Zod schemas and types |
| `src/db/` | Drizzle schema, client, seed script and seed data |
| `drizzle/` | Generated SQL migrations |
| `src/app/` | Landing page and `/api/health` |
| `docs/` | Planning specs (these use the earlier working name, BioPulse KSA) |
