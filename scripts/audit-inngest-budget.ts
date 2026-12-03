import { jobDefinitions } from "../src/lib/background/registry";
import "../src/jobs/registry";

// Conservative model: every connected account has a dirty catalog every hour,
// and every token-check performs its step. ML webhooks share the sales steps.
export function estimateBackgroundBudget(tenants = 3, historyOrdersPerTenant = 100, days = 31) {
  const specs: Record<string, { cron: string; daily: number; steps: number }> = {
    "sync-orders-dispatcher": { cron: "*/5 * * * *", daily: 288, steps: Math.ceil(tenants / 2) },
    "sync-products-dispatcher": { cron: "0 * * * *", daily: 24, steps: tenants },
    "refresh-meli-tokens": { cron: "0 * * * *", daily: 24, steps: 1 },
    "cleanup-zombie-users": { cron: "0 3 * * *", daily: 1, steps: 1 },
    "apply-subscription-downgrades": { cron: "0 * * * *", daily: 24, steps: 1 },
    "full-replenishment-analysis": { cron: "0 4 * * *", daily: 1, steps: 1 + tenants },
    "reconcile-shipments-dispatcher": { cron: "0 */6 * * *", daily: 4, steps: tenants },
    "reconcile-cancellations-dispatcher": { cron: "0 */3 * * *", daily: 8, steps: tenants },
    "orders-deep-reconciliation": { cron: "0 4 * * *", daily: 1, steps: 1 },
  };
  const rows = [...jobDefinitions.values()].flatMap(job => job.triggers.filter(t => t.cron).map(trigger => {
    const spec = specs[job.id];
    if (!spec || spec.cron !== trigger.cron) throw new Error(`Budget needs review: ${job.id} ${trigger.cron}`);
    return { function: job.id, executions: days * spec.daily * (1 + spec.steps) };
  }));
  rows.push({ function: "orders-history-recovery", executions: days * tenants * (3 + Math.ceil(historyOrdersPerTenant / 5)) });
  const total = rows.reduce((sum, row) => sum + row.executions, 0);
  return { tenants, days, historyOrdersPerTenant, rows, total, withTenPercentRetries: Math.ceil(total * 1.1), freeLimit: 50000 };
}

if (require.main === module) {
  const budget = estimateBackgroundBudget();
  console.table(budget.rows);
  console.log(JSON.stringify({ ...budget, rows: undefined }, null, 2));
  console.log("Excludes one-time cutover/backfill, failure callbacks and user-triggered AI/payment/WhatsApp jobs. Verify actual Inngest Usage after rollout.");
  if (budget.withTenPercentRetries >= budget.freeLimit) process.exitCode = 1;
}
