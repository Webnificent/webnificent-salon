import { deliverDueNotifications } from "@/salon/notifications";
import { expireUnpaidHolds } from "@/salon/payments";
import { system } from "./db";

/** Background jobs, run every minute by the worker process or the cron endpoint. */
export async function runJobs() {
  const expired = await expireUnpaidHolds();
  const sent = await deliverDueNotifications(100);
  // trials that ended without a subscription
  const trials = await system.query(`UPDATE salons SET subscription_status = 'past_due' WHERE subscription_status = 'trialing' AND trial_ends_at < now() - interval '3 days' RETURNING id`);
  await system.query(`DELETE FROM sessions WHERE expires_at < now()`);
  await system.query(`DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`);
  return { expired, sent, trialsEnded: trials.length };
}
