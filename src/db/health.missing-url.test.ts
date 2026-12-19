import assert from "node:assert/strict";
import { it } from "node:test";

import { checkDatabaseHealth } from "./health";

// Separate from health.unreachable.test.ts because Node caches the failed client import,
// and the test runner gives each file its own process.
it("returns a 503 when DATABASE_URL is missing", async (t) => {
  delete process.env.DATABASE_URL;
  const logError = t.mock.method(console, "error", () => {});

  const response = await checkDatabaseHealth();

  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { status: "error", database: "unavailable" });
  assert.match(String(logError.mock.calls[0]?.arguments[1]), /DATABASE_URL is not set/);
});
