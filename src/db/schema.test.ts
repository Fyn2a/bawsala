import assert from "node:assert/strict";
import { it } from "node:test";

import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import * as schema from "./schema";

it("enables row-level security on every table", () => {
  const tables = Object.values(schema).flatMap((value) =>
    is(value, PgTable) ? [getTableConfig(value)] : [],
  );

  assert.ok(tables.length >= 5, "expected to find the schema's tables");
  assert.deepEqual(
    tables.filter(({ enableRLS }) => !enableRLS).map(({ name }) => name),
    [],
  );
});
