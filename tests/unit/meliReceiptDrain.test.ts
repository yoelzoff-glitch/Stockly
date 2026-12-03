import { test } from "node:test";
import assert from "node:assert/strict";

const statuses: any[] = [];
const synced: string[] = [];
function boundary(path: string, exports: any) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
}
boundary("../../src/lib/security/idempotency", { updateWebhookEventStatus: async (...args: any[]) => statuses.push(args) });
boundary("../../src/services/meli/syncOrders", { syncOrders: async (_tenant: string, id: string) => { synced.push(id); } });
boundary("../../src/services/meli/syncShipments", { syncShipments: async () => { throw new Error("shipment unavailable"); } });
const { drainWebhookReceipts } = require("../../src/services/meli/drainWebhookReceipts");

test("receipt failures stay retriable while other notifications complete; completed work is acknowledged", async () => {
  const rows = [
    { id: "bad", topic: "shipments", event_data: { resource: "/shipments/1" }, attempts: 0 },
    { id: "good", topic: "orders_v2", event_data: { resource: "/orders/2" }, attempts: 0 },
  ];
  let predicate = "";
  const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q,
    or: (value: string) => { predicate = value; return q; }, limit: async () => ({ data: rows, error: null }) };
  const result = await drainWebhookReceipts("tenant", Date.now() + 10000, { from: () => q });
  assert.equal(result.completed, 1);
  assert.deepEqual(synced, ["2"]);
  assert.ok(predicate.includes("status.eq.processing,updated_at.lt."), "crashed workers' receipts are reclaimable");
  assert.ok(statuses.some(([id, status]) => id === "bad" && status === "retrying"));
  assert.ok(statuses.some(([id, status]) => id === "good" && status === "completed"));
  const before = statuses.length;
  await drainWebhookReceipts("tenant", Date.now() - 1, { from: () => q });
  assert.equal(statuses.length, before, "budget leaves remaining durable receipts untouched");
});
