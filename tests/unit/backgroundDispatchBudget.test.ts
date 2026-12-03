import { test } from "node:test";
import assert from "node:assert/strict";

const sent: any[] = [];
const dirty: string[] = [];
function boundary(path: string, exports: any) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports } as any;
}
boundary("../../src/inngest/client", { inngest: { send: async (event: any) => { sent.push(event); return { ids: ["sent"] }; }, createFunction: () => {} } });
boundary("../../src/services/meli/productCoalescer", { markProductCatalogDirty: async (tenant: string) => { dirty.push(tenant); } });
boundary("../../src/lib/security/idempotency", { updateWebhookEventStatus: async () => {} });
const { dispatchBackgroundEvent } = require("../../src/lib/background/dispatch");

test("ML bursts with persisted receipts consume no Inngest events; payments and explicit syncs still dispatch", async () => {
  const old = process.env.LIBRETAX_BACKGROUND_PROVIDER;
  process.env.LIBRETAX_BACKGROUND_PROVIDER = "inngest";
  try {
    for (const name of ["meli/items.updated", "meli/orders.updated", "meli/shipments.updated"]) {
      for (let i = 0; i < 20; i++) await dispatchBackgroundEvent({ name, data: { tenantId: "tenant", eventId: `receipt-${i}` } });
    }
    assert.equal(sent.length, 0);
    assert.equal(dirty.length, 20);
    await dispatchBackgroundEvent({ name: "mercadopago/subscription.updated", data: { eventId: "payment" } });
    await dispatchBackgroundEvent({ name: "meli/tenant.sync-orders.requested", data: { tenantId: "tenant" } });
    await dispatchBackgroundEvent({ name: "meli/orders.updated", data: { tenantId: "tenant", resource: "/orders/1" } });
    assert.equal(sent.length, 3, "events without durable receipts cannot be silently dropped");
  } finally {
    if (old === undefined) delete process.env.LIBRETAX_BACKGROUND_PROVIDER;
    else process.env.LIBRETAX_BACKGROUND_PROVIDER = old;
  }
});
