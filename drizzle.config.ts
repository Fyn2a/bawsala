import "./src/db/load-env";

import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    // `||` rather than `??`, so a blank DIRECT_URL= line also falls back to DATABASE_URL.
    // The empty fallback lets db:generate run offline; migrate and push reject it.
    url: process.env.DIRECT_URL || process.env.DATABASE_URL || "",
  },
});
