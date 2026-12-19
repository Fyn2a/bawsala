import { connection } from "next/server";

import { checkDatabaseHealth } from "@/db/health";

export async function GET(): Promise<Response> {
  // Opt out of prerendering so the check runs on every request, never at build time.
  await connection();

  return checkDatabaseHealth();
}
