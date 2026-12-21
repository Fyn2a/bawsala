import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate as nextTick } from "node:timers/promises";

import { mapWithConcurrency } from "./concurrency";

it("keeps the order and never exceeds the limit", async () => {
  let active = 0;
  let peak = 0;
  const results = await mapWithConcurrency([5, 1, 4, 2, 3], 3, async (ticks) => {
    active += 1;
    peak = Math.max(peak, active);
    for (let tick = 0; tick < ticks; tick += 1) {
      await nextTick();
    }
    active -= 1;
    return ticks * 10;
  });
  assert.deepEqual(results, [50, 10, 40, 20, 30]);
  assert.equal(peak, 3);
  assert.deepEqual(await mapWithConcurrency([], 3, async () => 1), []);
});
