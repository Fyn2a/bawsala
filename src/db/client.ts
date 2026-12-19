import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const globalForDb = globalThis as typeof globalThis & {
  bawsalaSqlClient?: postgres.Sql;
};

function createSqlClient(): postgres.Sql {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Add it to .env.local (see README.md).");
  }
  // Supabase's transaction pooler (port 6543) does not support prepared statements.
  // The 10-second timeout (default 30) makes an unreachable database fail fast.
  return postgres(connectionString, { prepare: false, connect_timeout: 10 });
}

const sqlClient = globalForDb.bawsalaSqlClient ?? createSqlClient();

// Next.js hot reloading re-evaluates this module; reuse one pool instead of leaking connections.
if (process.env.NODE_ENV !== "production") {
  globalForDb.bawsalaSqlClient = sqlClient;
}

export const db = drizzle(sqlClient, { schema });

/** Closes the pool so CLI scripts can exit. Do not call from Next.js request handlers. */
export async function closeDb(): Promise<void> {
  globalForDb.bawsalaSqlClient = undefined;
  await sqlClient.end({ timeout: 5 });
}
