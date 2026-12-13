import { type Db, system, withTenant } from "@/core/db";
import { NotFoundError, UserError } from "@/core/errors";
import { stripe } from "@/core/billing/stripe";
import { randomToken, sha256 } from "@/core/crypto";
import { logEvent, setAppointmentStatus } from "./appointments";
import { appUrl, queueAppointmentNotice } from "./notifications";
import { money } from "./time";
import { isTestAccount } from "./connect";

export const METHOD_LABEL: Record<string, string> = {
  card_online: "Card (online)", card_terminal: "Card (in salon)", cash: "Cash", bank_transfer: "Bank transfer", other: "Other",
};
export const KIND_LABEL: Record<string, string> = {
  deposit: "Deposit", payment: "Payment", refund: "Refund", no_show_fee: "No-show fee", cancellation_fee: "Late cancellation fee",
};

export async function appointmentBalance(db: Db, appointmentId: string) {
  const r = await db.one<{ due: number; paid: number; refunded: number; fees: number }>(
    `SELECT (a.total_pence - a.discount_pence) AS due,
            COALESCE(SUM(p.amount_pence) FILTER (WHERE p.kind IN ('deposit','payment') AND p.status = 'succeeded'), 0)::int AS paid,
            COALESCE(SUM(p.amount_pence) FILTER (WHERE p.kind = 'refund' AND p.status = 'succeeded'), 0)::int AS refunded,
            COALESCE(SUM(p.amount_pence) FILTER (WHERE p.kind IN ('no_show_fee','cancellation_fee') AND p.status = 'succeeded'), 0)::int AS fees
       FROM appointments a LEFT JOIN payments p ON p.appointment_id = a.id
      WHERE a.id = $1 GROUP BY a.id`, [appointmentId],
  );
  return { ...r, outstanding: Math.max(0, r.due - (r.paid - r.refunded)) };
}

/** Record an in-salon payment (cash, card terminal...). Split payments are simply several of these. */
export async function recordPayment(
  db: Db,
  input: { appointmentId: string; method: string; amountPence: number; tipPence?: number; kind?: "payment" | "no_show_fee" | "cancellation_fee"; note?: string | null; userId: string; actorLabel: string },
) {
  if (!Number.isInteger(input.amountPence) || input.amountPence <= 0) throw new UserError("Enter an amount greater than zero.");
  if (!["card_terminal", "cash", "bank_transfer", "other"].includes(input.method)) throw new UserError("Choose a payment method.");
  const a = await db.maybe<{ customer_id: string | null }>(`SELECT customer_id FROM appointments WHERE id = $1`, [input.appointmentId]);
  if (!a) throw new NotFoundError("Appointment");
  const kind = input.kind ?? "payment";
  if (kind === "payment") {
    const bal = await appointmentBalance(db, input.appointmentId);
    if (input.amountPence > bal.outstanding) throw new UserError("That's more than the outstanding balance.");
  }
  const p = await db.one<{ id: string }>(
    `INSERT INTO payments (salon_id, appointment_id, customer_id, kind, method, amount_pence, tip_pence, status, note, created_by)
     VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, 'succeeded', $7, $8) RETURNING id`,
    [input.appointmentId, a.customer_id, kind, input.method, input.amountPence, input.tipPence ?? 0, input.note ?? null, input.userId],
  );
  await logEvent(db, input.appointmentId, { userId: input.userId, label: input.actorLabel }, "payment", { kind, method: input.method, amount: input.amountPence });
  return p.id;
}

export async function applyDiscount(db: Db, appointmentId: string, discountPence: number, actor: { userId: string; label: string }) {
  const a = await db.maybe<{ total_pence: number }>(`SELECT total_pence FROM appointments WHERE id = $1`, [appointmentId]);
  if (!a) throw new NotFoundError("Appointment");
  if (discountPence < 0 || discountPence > a.total_pence) throw new UserError("Discount must be between zero and the appointment total.");
  await db.query(`UPDATE appointments SET discount_pence = $2 WHERE id = $1`, [appointmentId, discountPence]);
  await logEvent(db, appointmentId, actor, "discount", { amount: discountPence });
}

export async function refundPayment(db: Db, paymentId: string, amountPence: number, actor: { userId: string; label: string }) {
  const p = await db.maybe<{ id: string; appointment_id: string | null; customer_id: string | null; kind: string; method: string; amount_pence: number; status: string; provider: string | null; provider_ref: string | null }>(
    `SELECT * FROM payments WHERE id = $1 FOR UPDATE`, [paymentId],
  );
  if (!p || p.status !== "succeeded" || p.kind === "refund") throw new UserError("Only completed payments can be refunded.");
  const already = await db.one<{ n: number }>(`SELECT COALESCE(SUM(amount_pence),0)::int AS n FROM payments WHERE refund_of = $1 AND status = 'succeeded'`, [paymentId]);
  if (!Number.isInteger(amountPence) || amountPence <= 0 || amountPence > p.amount_pence - already.n) throw new UserError("Refund amount is more than what's left to refund.");
  let providerRef: string | null = null;
  if (p.method === "card_online" && p.provider === "stripe" && p.provider_ref) {
    const s = stripe();
    if (!s) throw new UserError("Online card refunds need Stripe to be configured.");
    // client payments are direct charges on the salon's own Stripe account, so refund them there
    const acct = await db.one<{ stripe_account_id: string | null }>(`SELECT stripe_account_id FROM salons WHERE id = app_salon_id()`);
    const r = await s.refunds.create({ payment_intent: p.provider_ref, amount: amountPence },
      acct.stripe_account_id ? { stripeAccount: acct.stripe_account_id } : undefined);
    providerRef = r.id;
  }
  await db.query(
    `INSERT INTO payments (salon_id, appointment_id, customer_id, kind, method, amount_pence, status, provider, provider_ref, refund_of, created_by)
     VALUES (app_salon_id(), $1, $2, 'refund', $3, $4, 'succeeded', $5, $6, $7, $8)`,
    [p.appointment_id, p.customer_id, p.method, amountPence, providerRef ? "stripe" : null, providerRef, p.id, actor.userId],
  );
  if (p.appointment_id) await logEvent(db, p.appointment_id, actor, "refund", { amount: amountPence });
}

// ---------------------------------------------------------------- online deposits

/**
 * Create a pending online payment and return the URL the customer should be sent to.
 * Uses Stripe Checkout when configured (on the salon's connected account if set); otherwise a test
 * payment page so the full flow can be exercised without keys.
 */
export async function startOnlinePayment(
  db: Db,
  input: { appointmentId: string; amountPence: number; kind: "deposit" | "payment"; salonName: string; currency: string; stripeAccountId: string | null; customerEmail: string | null; returnPath: string },
) {
  if (stripe() && (!input.stripeAccountId || isTestAccount(input.stripeAccountId))) throw new UserError("This salon hasn't finished setting up card payments yet.");
  const a = await db.one<{ customer_id: string | null; ref: string }>(`SELECT customer_id, ref FROM appointments WHERE id = $1`, [input.appointmentId]);
  const stubToken = randomToken(18);
  const pay = await db.one<{ id: string }>(
    `INSERT INTO payments (salon_id, appointment_id, customer_id, kind, method, amount_pence, status, provider, note)
     VALUES (app_salon_id(), $1, $2, $3, 'card_online', $4, 'pending', $5, $6) RETURNING id`,
    [input.appointmentId, a.customer_id, input.kind, input.amountPence, stripe() ? "stripe" : "stub", stripe() ? null : `stub:${sha256(stubToken)}`],
  );
  const s = stripe();
  if (!s) return `${appUrl()}/pay/test/${pay.id}?t=${stubToken}`;
  const session = await s.checkout.sessions.create(
    {
      mode: "payment",
      customer_email: input.customerEmail ?? undefined,
      line_items: [{ quantity: 1, price_data: { currency: input.currency.toLowerCase(), unit_amount: input.amountPence, product_data: { name: `${input.kind === "deposit" ? "Deposit" : "Payment"} – ${input.salonName} (${a.ref})` } } }],
      metadata: { payment_id: pay.id },
      payment_intent_data: { metadata: { payment_id: pay.id } },
      success_url: `${appUrl()}${input.returnPath}?paid=1`,
      cancel_url: `${appUrl()}${input.returnPath}?cancelled=1`,
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    },
    { stripeAccount: input.stripeAccountId! },
  );
  return session.url!;
}

/**
 * Mark an online payment as succeeded (called from the Stripe webhook or the test payment page).
 * Idempotent. Looks up the owning salon, then does all work inside that salon's RLS context.
 */
export async function completeOnlinePayment(paymentId: string, providerRef: string | null) {
  const owner = await system.maybe<{ salon_id: string }>(`SELECT salon_id FROM payments WHERE id = $1`, [paymentId]);
  if (!owner) throw new NotFoundError("Payment");
  return withTenant(owner.salon_id, null, async (db) => {
    const p = await db.one<{ status: string; appointment_id: string | null }>(`SELECT status, appointment_id FROM payments WHERE id = $1 FOR UPDATE`, [paymentId]);
    if (p.status === "succeeded") return p.appointment_id;
    await db.query(`UPDATE payments SET status = 'succeeded', provider_ref = COALESCE($2, provider_ref) WHERE id = $1`, [paymentId, providerRef]);
    if (p.appointment_id) {
      const a = await db.one<{ status: string }>(`SELECT status FROM appointments WHERE id = $1`, [p.appointment_id]);
      if (a.status === "pending_payment") {
        await setAppointmentStatus(db, p.appointment_id, "booked", { actor: { userId: null, label: "Online payment" } });
      } else if (a.status === "cancelled") {
        // hold expired before payment landed: keep the money recorded, flag for the salon
        await logEvent(db, p.appointment_id, { userId: null, label: "System" }, "late_payment", { paymentId });
      }
      const amt = await db.one<{ amount_pence: number; currency: string }>(`SELECT p.amount_pence, s.currency FROM payments p, salons s WHERE p.id = $1 AND s.id = app_salon_id()`, [paymentId]);
      await queueAppointmentNotice(db, p.appointment_id, "payment_receipt", { extra: { amount: money(amt.amount_pence, amt.currency) } });
    }
    return p.appointment_id;
  });
}

export async function failOnlinePayment(paymentId: string) {
  const owner = await system.maybe<{ salon_id: string }>(`SELECT salon_id FROM payments WHERE id = $1`, [paymentId]);
  if (!owner) return;
  await withTenant(owner.salon_id, null, (db) => db.query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [paymentId]));
}

/** Release booking holds whose deposit was never paid. Run by the worker. */
export async function expireUnpaidHolds() {
  const rows = await system.query<{ id: string; salon_id: string }>(
    `SELECT id, salon_id FROM appointments WHERE status = 'pending_payment' AND hold_expires_at < now() LIMIT 200`,
  );
  for (const r of rows) {
    await withTenant(r.salon_id, null, async (db) => {
      await setAppointmentStatus(db, r.id, "cancelled", { actor: { userId: null, label: "System" }, reason: "Deposit not paid in time", by: "system", notify: false });
      await db.query(`UPDATE payments SET status = 'cancelled' WHERE appointment_id = $1 AND status = 'pending'`, [r.id]);
    });
  }
  return rows.length;
}
