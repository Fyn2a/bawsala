// Must stay first: client.ts reads DATABASE_URL when it is imported.
import "./load-env";

import { sql } from "drizzle-orm";

import { institutionSeedListSchema } from "../lib/types";
import { closeDb, db } from "./client";
import { ksaInstitutions } from "./schema";
import institutionsJson from "./seed-data/institutions.json";

async function seedInstitutions(): Promise<number> {
  const institutions = institutionSeedListSchema.parse(institutionsJson);

  const rows = await db
    .insert(ksaInstitutions)
    .values(institutions)
    .onConflictDoUpdate({
      target: ksaInstitutions.slug,
      set: {
        shortName: sql`excluded.short_name`,
        fullName: sql`excluded.full_name`,
        rorId: sql`excluded.ror_id`,
        // Re-seeding with null must not erase an OpenAlex ID resolved by the pipeline.
        openalexId: sql`coalesce(excluded.openalex_id, ${ksaInstitutions.openalexId})`,
      },
    })
    .returning({ slug: ksaInstitutions.slug });

  return rows.length;
}

async function main(): Promise<void> {
  try {
    const count = await seedInstitutions();
    console.log(`Seeded ${count} KSA institutions.`);
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error);
  process.exitCode = 1;
});
