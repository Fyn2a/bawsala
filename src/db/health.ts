import { ksaInstitutions } from "./schema";

const NO_STORE = { "Cache-Control": "no-store" };

/** Queries a seeded table, so a healthy result proves both connectivity and migrations. */
export async function checkDatabaseHealth(): Promise<Response> {
  try {
    // Imported here so a missing DATABASE_URL becomes a 503 rather than a build failure.
    const { db } = await import("./client");
    const institutions = await db.$count(ksaInstitutions);

    return Response.json(
      { status: "ok", database: "connected", institutions },
      { headers: NO_STORE },
    );
  } catch (error) {
    // Details stay in the server log: driver errors can reveal the database host and user.
    console.error("Health check failed:", error);

    return Response.json(
      { status: "error", database: "unavailable" },
      { status: 503, headers: NO_STORE },
    );
  }
}
