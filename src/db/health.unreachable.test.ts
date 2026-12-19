import assert from "node:assert/strict";
import { it } from "node:test";
import { inspect } from "node:util";

import { checkDatabaseHealth } from "./health";

it("returns a 503 without leaking details when the database is unreachable", async (t) => {
  // Port 1 on localhost refuses connections, so no real database is contacted.
  process.env.DATABASE_URL = "postgresql://user:secret@127.0.0.1:1/unreachable";
  const logError = t.mock.method(console, "error", () => {});

  const response = await checkDatabaseHealth();
  const { closeDb } = await import("./client");
  await closeDb();

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  // The exact body proves that no driver error or connection detail is exposed.
  assert.deepEqual(await response.json(), { status: "error", database: "unavailable" });
  assert.match(inspect(logError.mock.calls[0]?.arguments[1]), /ECONNREFUSED/);
});
