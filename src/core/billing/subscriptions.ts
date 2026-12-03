import type Stripe from "stripe";
import { system, systemTx } from "../db";
import { UserError } from "../errors";
import { audit } from "../audit";
import { stripe } from "./stripe";

export const SMS_BUNDLES = [
  { credits: 250, price_pence: 1000 },
  { credits: 1000, price_pence: 3500 },
  { credits: 5000, price_pence: 15000 },
];

const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

async function assertFits(salonId: string, planCode: string) {
  const plan = await system.maybe<{ max_staff: number | null; name: string; price_pence: number; stripe_price_id: string | null }>(
    `SELECT max_staff, name, price_pence, stripe_price_id FROM plans WHERE code = $1`, [planCode]);
  if (!plan) throw new UserError("Unknown plan.");
  const n = (await system.one<{ n: number }>(`SELECT count(*)::int AS n FROM staff WHERE salon_id = $1 AND active`, [salonId])).n;
  if (plan.max_staff != null && n > plan.max_staff) {
    throw new UserError(`The ${plan.name} plan allows ${plan.max_staff} team member${plan.max_staff === 1 ? "" : "s"}. Deactivate ${n - plan.max_staff} first.`);
  }
  return plan;
}

/** Subscribe or switch plan. Returns a URL to redirect to (Stripe Checkout), or null if applied immediately. */
export async function changePlan(salonId: string, planCode: string, actorUserId: string): Promise<string | null> {
  const plan = await assertFits(salonId, planCode);
  const s = stripe();
  const salon = await system.one<{ stripe_subscription_id: string | null; stripe_customer_id: string | null; email: string | null; name: string }>(
    `SELECT stripe_subscription_id, stripe_customer_id, email, name FROM salons WHERE id = $1`, [salonId]);
  if (s) {
    const price = plan.stripe_price_id
      ? { price: plan.stripe_price_id }
      : { price_data: { currency: "gbp", unit_amount: plan.price_pence, recurring: { interval: "month" as const }, product_data: { name: `Webnificent ${plan.name}` } } };
    if (salon.stripe_subscription_id) {
      const sub = await s.subscriptions.retrieve(salon.stripe_subscription_id);
      const priceId = plan.stripe_price_id ?? (await s.prices.create({
        currency: "gbp", unit_amount: plan.price_pence, recurring: { interval: "month" }, product_data: { name: `Webnificent ${plan.name}` },
      })).id;
      await s.subscriptions.update(sub.id, { items: [{ id: sub.items.data[0].id, price: priceId }], proration_behavior: "create_prorations", metadata: { salon_id: salonId, plan_code: planCode } });
      await system.query(`UPDATE salons SET plan_code = $2 WHERE id = $1`, [salonId, planCode]);
      await audit(system, { salonId, actorUserId, action: "billing.plan_changed", data: { planCode } });
      return null;
    }
    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer: salon.stripe_customer_id ?? undefined,
      customer_email: salon.stripe_customer_id ? undefined : salon.email ?? undefined,
      line_items: [{ quantity: 1, ...price }],
      metadata: { kind: "subscription", salon_id: salonId, plan_code: planCode },
      subscription_data: { metadata: { salon_id: salonId, plan_code: planCode } },
      success_url: `${appUrl()}/app/billing?subscribed=1`,
      cancel_url: `${appUrl()}/app/billing`,
    });
    return session.url;
  }
  // test mode: activate immediately and record a paid invoice
  await systemTx(async (db) => {
    await db.query(
      `UPDATE salons SET plan_code = $2, subscription_status = 'active', current_period_end = GREATEST(COALESCE(current_period_end, now()), now()) + interval '1 month' WHERE id = $1`,
      [salonId, planCode]);
    await db.query(
      `INSERT INTO subscription_invoices (salon_id, plan_code, amount_pence, status, period_start, period_end, provider_ref) VALUES ($1, $2, $3, 'paid', now(), now() + interval '1 month', 'test')`,
      [salonId, planCode, plan.price_pence]);
    await audit(db, { salonId, actorUserId, action: "billing.plan_changed", data: { planCode, mode: "test" } });
  });
  return null;
}

export async function cancelSubscription(salonId: string, actorUserId: string) {
  const s = stripe();
  const salon = await system.one<{ stripe_subscription_id: string | null }>(`SELECT stripe_subscription_id FROM salons WHERE id = $1`, [salonId]);
  if (s && salon.stripe_subscription_id) await s.subscriptions.update(salon.stripe_subscription_id, { cancel_at_period_end: true });
  await system.query(`UPDATE salons SET subscription_status = 'cancelled', current_period_end = COALESCE(current_period_end, now()) WHERE id = $1`, [salonId]);
  await audit(system, { salonId, actorUserId, action: "billing.cancelled" });
}

export async function buySmsCredits(salonId: string, bundleIndex: number, actorUserId: string): Promise<string | null> {
  const b = SMS_BUNDLES[bundleIndex];
  if (!b) throw new UserError("Choose a bundle.");
  const s = stripe();
  if (s) {
    const session = await s.checkout.sessions.create({
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: b.price_pence, product_data: { name: `${b.credits} SMS credits` } } }],
      metadata: { kind: "sms", salon_id: salonId, credits: String(b.credits) },
      success_url: `${appUrl()}/app/billing?sms=1`, cancel_url: `${appUrl()}/app/billing`,
    });
    return session.url;
  }
  await system.query(`UPDATE salons SET sms_credits = sms_credits + $2 WHERE id = $1`, [salonId, b.credits]);
  await audit(system, { salonId, actorUserId, action: "billing.sms_credits", data: { credits: b.credits, mode: "test" } });
  return null;
}

/** Platform Stripe webhook: subscriptions, SMS bundles. (Client deposits are handled in payments.) */
export async function handleBillingEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed": {
      const cs = event.data.object as Stripe.Checkout.Session;
      const salonId = cs.metadata?.salon_id;
      if (!salonId) return;
      if (cs.metadata?.kind === "subscription") {
        await system.query(
          `UPDATE salons SET plan_code = $2, subscription_status = 'active', stripe_customer_id = $3, stripe_subscription_id = $4 WHERE id = $1`,
          [salonId, cs.metadata.plan_code, cs.customer as string, cs.subscription as string]);
      } else if (cs.metadata?.kind === "sms") {
        await system.query(`UPDATE salons SET sms_credits = sms_credits + $2 WHERE id = $1`, [salonId, Number(cs.metadata.credits)]);
      }
      return;
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const inv = event.data.object as Stripe.Invoice;
      const salon = await system.maybe<{ id: string; plan_code: string }>(`SELECT id, plan_code FROM salons WHERE stripe_customer_id = $1`, [inv.customer as string]);
      if (!salon) return;
      const paid = event.type === "invoice.paid";
      const line = inv.lines.data[0];
      await system.query(
        `UPDATE salons SET subscription_status = $2, current_period_end = COALESCE(to_timestamp($3), current_period_end) WHERE id = $1`,
        [salon.id, paid ? "active" : "past_due", paid ? line?.period?.end ?? null : null]);
      await system.query(
        `INSERT INTO subscription_invoices (salon_id, plan_code, amount_pence, status, period_start, period_end, provider_ref)
         VALUES ($1, $2, $3, $4, to_timestamp($5), to_timestamp($6), $7)`,
        [salon.id, salon.plan_code, inv.amount_paid || inv.amount_due, paid ? "paid" : "failed", line?.period?.start ?? Date.now() / 1000, line?.period?.end ?? Date.now() / 1000, inv.id]);
      return;
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      await system.query(`UPDATE salons SET subscription_status = 'cancelled' WHERE stripe_subscription_id = $1`, [sub.id]);
      return;
    }
  }
}
