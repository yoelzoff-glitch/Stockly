import { createAdminClient } from "@/lib/supabase/admin";
import { updateWebhookEventStatus } from "@/lib/security/idempotency";
import { syncOrders } from "./syncOrders";
import { syncShipments } from "./syncShipments";
import { logger } from "@/lib/errors/logger";

// Called only while holding the tenant's sync_orders lease. Receipt processing
// survives restarts and costs no extra Inngest runs or steps per notification.
export async function drainWebhookReceipts(tenantId: string, deadline: number, client = createAdminClient()) {
  const staleBefore = new Date(Date.now() - 330000).toISOString();
  const { data, error } = await client.from("webhook_events")
    .select("id,topic,event_data,attempts")
    .eq("tenant_id", tenantId).eq("provider", "mercadolibre")
    .in("topic", ["orders", "orders_v2", "shipments"])
    .or(`status.in.(received,queued,retrying),and(status.eq.processing,updated_at.lt.${staleBefore})`)
    .order("created_at").limit(20);
  if (error) throw new Error(`Cannot read webhook receipts: ${error.message}`);
  let completed = 0;
  for (const receipt of data || []) {
    if (Date.now() >= deadline) break;
    try {
      const resource = receipt.event_data?.resource;
      const id = typeof resource === "string" ? resource.split("/").pop() : undefined;
      if (!id || !/^\d+$/.test(id)) throw new Error("Invalid webhook resource");
      await updateWebhookEventStatus(receipt.id, "processing");
      if (receipt.topic === "shipments") await syncShipments(tenantId, id, { source: "webhook" });
      else await syncOrders(tenantId, id, undefined, { source: "webhook" });
      await updateWebhookEventStatus(receipt.id, "completed");
      completed++;
    } catch (err: any) {
      const exhausted = (receipt.attempts || 0) + 1 >= 6;
      await updateWebhookEventStatus(receipt.id, exhausted ? "dead_letter" : "retrying", {
        incrementAttempts: true, lastErrorCode: "MELI_RECEIPT_SYNC_FAILED", lastErrorMessage: err?.message,
      });
      logger.error({ event: "MELI_RECEIPT_SYNC_FAILED", tenantId, eventId: receipt.id, exhausted, message: err?.message });
    }
  }
  return { completed };
}
