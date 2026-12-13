import { deliverDueNotifications } from "@/salon/notifications";
import { expireUnpaidHolds } from "@/salon/payments";
import { runMarketingAutomations } from "@/salon/marketing";
import { system } from "./db";

let lastMarketing = 0;

/** Background jobs, run every minute by the worker process or the cron endpoint. */
export async function runJobs() {
  const expired = await expireUnpaidHolds();
  // automatic win-back and birthday messages: checking every 15 minutes is plenty
  if (Date.now() - lastMarketing > 15 * 60_000) {
    lastMarketing = Date.now();
    await runMarketingAutomations().catch((e) => console.error("[jobs] marketing", e));
  }
  const sent = await deliverDueNotifications(100);
  // trials that ended without a subscription
  const trials = await system.query(`UPDATE salons SET subscription_status = 'past_due' WHERE subscription_status = 'trialing' AND trial_ends_at < now() - interval '3 days' RETURNING id`);
  await system.query(`DELETE FROM sessions WHERE expires_at < now()`);
  await system.query(`DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`);
  return { expired, sent, trialsEnded: trials.length };
}
