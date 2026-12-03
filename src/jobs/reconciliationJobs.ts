import { defineJob } from "@/lib/background/registry";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncShipments } from "@/services/meli/syncShipments";
import { syncCancellations } from "@/services/meli/syncCancellations";
import { logger } from "@/lib/errors/logger";

const BATCH_PAGE_SIZE = 50;

/**
 * Background safety reconciliation for Shipments: Runs every 6 hours
 */
export const reconcileShipmentsDispatcherJob = defineJob(
  {
    id: "reconcile-shipments-dispatcher",
    triggers: [{ cron: "0 */6 * * *" }],
  },
  async ({ step }) => {
    const supabase = createAdminClient();
    const { data: accounts, error } = await supabase
      .from("meli_accounts")
      .select("tenant_id, tenants!meli_accounts_tenant_id_fkey!inner(is_demo)")
      .eq("status", "connected")
      .eq("tenants.is_demo", false)
      .limit(BATCH_PAGE_SIZE);

    if (error) throw new Error(error.message);
    if (!accounts || accounts.length === 0) {
      return { reconciled: 0 };
    }

    const tenantIds = Array.from(new Set(accounts.map((a: any) => a.tenant_id)));
    let reconciledCount = 0;

    for (const tenantId of tenantIds) {
      await step.run(`reconcile-shipments-${tenantId}`, async () => {
        try {
          logger.info({
            event: "RECONCILE_SHIPMENTS_STARTED",
            tenantId,
          });
          await syncShipments(tenantId, undefined, { source: "cron_incremental" });
          reconciledCount++;
        } catch (err: any) {
          logger.error({
            event: "RECONCILE_SHIPMENTS_FAILED",
            tenantId,
            error: err?.message,
          });
          throw err;
        }
      });
    }

    return { reconciled: reconciledCount };
  }
);

/**
 * Background safety reconciliation for Cancellations: Runs every 3 hours
 */
export const reconcileCancellationsDispatcherJob = defineJob(
  {
    id: "reconcile-cancellations-dispatcher",
    triggers: [{ cron: "0 */3 * * *" }],
  },
  async ({ step }) => {
    const supabase = createAdminClient();
    const { data: accounts, error } = await supabase
      .from("meli_accounts")
      .select("tenant_id, tenants!meli_accounts_tenant_id_fkey!inner(is_demo)")
      .eq("status", "connected")
      .eq("tenants.is_demo", false)
      .limit(BATCH_PAGE_SIZE);

    if (error) throw new Error(error.message);
    if (!accounts || accounts.length === 0) {
      return { reconciled: 0 };
    }

    const tenantIds = Array.from(new Set(accounts.map((a: any) => a.tenant_id)));
    let reconciledCount = 0;

    for (const tenantId of tenantIds) {
      await step.run(`reconcile-cancellations-${tenantId}`, async () => {
        try {
          logger.info({
            event: "RECONCILE_CANCELLATIONS_STARTED",
            tenantId,
          });
          await syncCancellations(tenantId, { source: "cron_incremental" });
          reconciledCount++;
        } catch (err: any) {
          logger.error({
            event: "RECONCILE_CANCELLATIONS_FAILED",
            tenantId,
            error: err?.message,
          });
          throw err;
        }
      });
    }

    return { reconciled: reconciledCount };
  }
);

/**
 * Sprint 40 Phase 5: Deep Safety Reconciliation for Orders: Runs daily (7-day historical window)
 */
export const reconcileOrdersDeepDispatcherJob = defineJob(
  {
    id: "orders-deep-reconciliation",
    triggers: [{ cron: "0 4 * * *" }],
  },
  async ({ step }) => {
    const isDeepEnabled = process.env.LIBRETAX_DEEP_ORDER_RECONCILIATION !== "false";
    if (!isDeepEnabled) {
      return { status: "skipped", reason: "deep_reconciliation_disabled" };
    }

    const supabase = createAdminClient();
    let dispatched = 0;
    for (let offset = 0; ; offset += BATCH_PAGE_SIZE) {
      const { data: accounts, error } = await supabase.from("meli_accounts")
        .select("tenant_id, tenants!meli_accounts_tenant_id_fkey!inner(is_demo)").eq("status", "connected")
        .eq("tenants.is_demo", false).order("tenant_id")
        .range(offset, offset + BATCH_PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      if (!accounts?.length) break;
      const tenantIds = [...new Set(accounts.map(a => a.tenant_id))];
      await step.sendEvent(`deep-orders-${offset}`, tenantIds.map(tenantId => ({
        id: `daily-orders-repair:${tenantId}:${new Date().toISOString().slice(0, 10)}`,
        name: "meli/orders.repair.requested" as any,
        data: { tenantId, dateFrom: new Date(Date.now() - 7 * 86400000).toISOString(), source: "cron_deep" },
      })));
      dispatched += tenantIds.length;
      if (accounts.length < BATCH_PAGE_SIZE) break;
    }
    return { dispatched };
  }
);
