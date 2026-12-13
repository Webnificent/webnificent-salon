"use server";

import { submitReview } from "@/salon/reviews";
import { ZodError } from "zod";
import { system, withTenant } from "@/core/db";
import { UserError } from "@/core/errors";
import { getSession } from "@/core/auth/session";
import { salonBySlug } from "@/core/tenancy/resolve";
import { bookingSalon, createOnlineBooking, customerCancel, customerReschedule } from "@/salon/booking";
import { startOnlinePayment } from "@/salon/payments";
import { rateLimit } from "@/core/ratelimit";
import { clientIp } from "@/core/auth/session";

type Result = { error?: string; redirect?: string };

function toResult(e: unknown): Result {
  if (e instanceof UserError) return { error: e.message };
  if (e instanceof ZodError) return { error: e.issues[0]?.message ?? "Please check your details." };
  console.error(e);
  return { error: "Something went wrong. Please try again." };
}

export async function bookAction(slug: string, payload: unknown): Promise<Result> {
  try {
    const ip = (await clientIp()) ?? "unknown";
    if (!rateLimit(`book:${ip}`, 10, 10 * 60_000)) throw new UserError("Too many booking attempts. Please wait a few minutes.");
    const salon = await salonBySlug(slug);
    if (!salon) throw new UserError("Salon not found.");
    const s = await getSession();
    const user = s && !s.mfaPending ? s : null;
    let linkUserId: string | null = null;
    if (user) {
      const u = await system.one<{ email_verified_at: Date | null }>(`SELECT email_verified_at FROM users WHERE id = $1`, [user.userId]);
      const email = String((payload as { email?: string })?.email ?? "").trim().toLowerCase();
      if (u.email_verified_at && email === user.email.toLowerCase()) linkUserId = user.userId;
    }
    const r = await createOnlineBooking(salon.id, payload, { userId: user?.userId ?? null, linkUserId, returnBase: "" });
    return { redirect: r.payUrl ?? `/manage/${r.manageToken}?booked=1` };
  } catch (e) {
    return toResult(e);
  }
}

async function apptByToken(token: string) {
  if (!/^[0-9a-f]{36}$/.test(token)) throw new UserError("Booking not found.");
  const a = await system.maybe<{ id: string; salon_id: string }>(`SELECT id, salon_id FROM appointments WHERE manage_token = $1`, [token]);
  if (!a) throw new UserError("Booking not found.");
  return a;
}

export async function manageCancelAction(token: string, reason: string): Promise<Result> {
  try {
    const a = await apptByToken(token);
    await customerCancel(a.salon_id, a.id, reason.slice(0, 500) || null);
    return { redirect: `/manage/${token}?cancelled=1` };
  } catch (e) {
    return toResult(e);
  }
}

export async function manageRescheduleAction(token: string, start: number): Promise<Result> {
  try {
    const a = await apptByToken(token);
    await customerReschedule(a.salon_id, a.id, start);
    return { redirect: `/manage/${token}?moved=1` };
  } catch (e) {
    return toResult(e);
  }
}

export async function payDepositAction(token: string): Promise<Result> {
  try {
    const a = await apptByToken(token);
    const url = await withTenant(a.salon_id, null, async (db) => {
      const appt = await db.one<{ status: string; deposit_pence: number; email: string | null }>(
        `SELECT a.status, a.deposit_pence, c.email FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = $1`, [a.id]);
      if (appt.status !== "pending_payment") throw new UserError("No payment is due for this booking.");
      const salon = await bookingSalon(db);
      await db.query(`UPDATE payments SET status = 'cancelled' WHERE appointment_id = $1 AND status = 'pending'`, [a.id]);
      await db.query(`UPDATE appointments SET hold_expires_at = GREATEST(hold_expires_at, now() + interval '15 minutes') WHERE id = $1`, [a.id]);
      return startOnlinePayment(db, {
        appointmentId: a.id, amountPence: appt.deposit_pence, kind: "deposit", salonName: salon.name, currency: salon.currency,
        stripeAccountId: salon.stripe_account_id, customerEmail: appt.email, returnPath: `/manage/${token}`,
      });
    });
    return { redirect: url };
  } catch (e) {
    return toResult(e);
  }
}

export async function reviewAction(token: string, rating: number, comment: string): Promise<Result> {
  try {
    const ip = (await clientIp()) ?? "unknown";
    if (!rateLimit(`review:${ip}`, 10, 10 * 60_000)) throw new UserError("Too many attempts. Please wait a few minutes.");
    const a = await apptByToken(token);
    await submitReview(a.salon_id, a.id, { rating, comment });
    return { redirect: `/manage/${token}?reviewed=1#review` };
  } catch (e) {
    return toResult(e);
  }
}
