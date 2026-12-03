import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/inngest/client";
import { usesVercelJobs, type BackgroundEvent } from "./registry";

export function recoveryEventName(functionId: string) {
  return `libretax/background.recover.${functionId}`;
}

export function groupHandoffJobs(jobs: any[]) {
  const groups = new Map<string, { ids: string[]; event: BackgroundEvent }>();
  for (const job of jobs) {
    const original = job.event as BackgroundEvent;
    const scheduled = original.name === "inngest/scheduled.timer";
    const incremental = !original.data?.resource &&
      ["meli/tenant.sync-orders.requested", "meli/tenant.sync-products.requested"].includes(original.name) &&
      ["cron_dispatcher", "health_check_repair"].includes(original.data?.source);
    // Only redundant periodic checks are coalesced. Webhooks, payments,
    // explicit repairs and user-requested work keep their individual receipts.
    const key = scheduled ? `schedule:${job.function_id}`
      : incremental ? `incremental:${job.function_id}:${original.data.tenantId}` : `job:${job.id}`;
    const existing = groups.get(key);
    if (existing) existing.ids.push(job.id);
    else groups.set(key, {
      ids: [job.id],
      event: {
        ...original,
        id: `vercel-cutover-v1:${key}`,
        name: scheduled ? recoveryEventName(job.function_id) : original.name,
      },
    });
  }
  return [...groups.values()];
}

/** The old authenticated cron drains receipts into Inngest, never executes them. */
export async function handoffVercelJobs(client = createAdminClient(), send = (event: BackgroundEvent) => inngest.send(event)) {
  if (usesVercelJobs()) throw new Error("Cannot hand off while Vercel owns background execution");
  const now = new Date().toISOString();
  const { data, error } = await client.from("background_jobs")
    .select("id,function_id,event,status,lease_expires_at")
    .or(`status.eq.pending,and(status.eq.running,lease_expires_at.lte.${now})`)
    .order("created_at").limit(1000);
  if (error) throw new Error(error.message);
  let migrated = 0;
  for (const group of groupHandoffJobs(data || [])) {
    await send(group.event);
    // Acknowledge only after Inngest accepted the event. Deterministic event IDs
    // protect a retry if the process stops between sending and acknowledging.
    const { error: updateError } = await client.from("background_jobs").update({
      status: "completed", steps: {}, lease_owner: null, lease_expires_at: null,
      last_error: `Handed off to Inngest: ${group.event.id}`, updated_at: now,
    }).in("id", group.ids).or(`status.eq.pending,and(status.eq.running,lease_expires_at.lte.${now})`);
    if (updateError) throw new Error(updateError.message);
    migrated += group.ids.length;
  }
  return { migrated };
}
