import { test } from "node:test";
import assert from "node:assert/strict";
import { groupHandoffJobs, handoffVercelJobs } from "../../src/lib/background/handoff";

test("handoff coalesces cron checks but preserves individual webhook and payment receipts", () => {
  const jobs = [
    ...[1, 2].map(id => ({ id: String(id), function_id: "sync-orders-dispatcher", event: { name: "inngest/scheduled.timer", data: {} } })),
    ...[3, 4].map(id => ({ id: String(id), function_id: "sync-orders-tenant-worker", event: { name: "meli/orders.updated", data: { tenantId: "a", resource: "/orders/10" } } })),
    ...[5, 6].map(id => ({ id: String(id), function_id: "payment", event: { name: "mercadopago/subscription.updated", data: { tenantId: "a" } } })),
    ...[7, 8].map(id => ({ id: String(id), function_id: "sync-orders-tenant-worker", event: { name: "meli/tenant.sync-orders.requested", data: { tenantId: "a", source: "cron_dispatcher" } } })),
  ];
  const groups = groupHandoffJobs(jobs);
  assert.equal(groups.length, 6);
  assert.equal(groups[0].event.name, "libretax/background.recover.sync-orders-dispatcher");
  assert.deepEqual(groups[0].ids, ["1", "2"]);
  assert.equal(new Set(groups.map(g => g.event.id)).size, 6);
  assert.deepEqual(groupHandoffJobs(jobs), groups, "retries reuse identical event IDs");
});

test("failed handoff never acknowledges the old durable receipt", async () => {
  const old = process.env.LIBRETAX_BACKGROUND_PROVIDER;
  process.env.LIBRETAX_BACKGROUND_PROVIDER = "inngest";
  let updated = false;
  const query: any = { select: () => query, or: () => query, order: () => query,
    limit: async () => ({ data: [{ id: "j", function_id: "payment", event: { name: "payment", data: {} } }], error: null }),
    update: () => { updated = true; return query; } };
  try {
    await assert.rejects(handoffVercelJobs({ from: () => query } as any, async () => { throw new Error("provider unavailable"); }), /provider unavailable/);
    assert.equal(updated, false);
  } finally {
    if (old === undefined) delete process.env.LIBRETAX_BACKGROUND_PROVIDER;
    else process.env.LIBRETAX_BACKGROUND_PROVIDER = old;
  }
});
