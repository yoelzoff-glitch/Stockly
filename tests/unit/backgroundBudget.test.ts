import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateBackgroundBudget } from "../../scripts/audit-inngest-budget";

test("actual registered schedules leave free-tier headroom for all three accounts in a 31-day month", () => {
  const budget = estimateBackgroundBudget(3, 100, 31);
  assert.equal(budget.rows.find(row => row.function === "sync-orders-dispatcher")?.executions, 31 * 288 * 3);
  assert.ok(budget.withTenPercentRetries < 45000, JSON.stringify(budget));
  assert.ok(estimateBackgroundBudget(1).total < budget.total);
  assert.ok(estimateBackgroundBudget(20).total > budget.freeLimit, "growth must be visible, not silently assumed to fit");
});
