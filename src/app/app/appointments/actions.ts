"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DateTime } from "luxon";
import { type ActionState, int, pence, safe, str, bool } from "@/core/action";
import type { Db } from "@/core/db";
import { ForbiddenError, UserError } from "@/core/errors";
import { salonAction, type SalonCtx } from "@/salon/context";
import { logEvent, createAppointment, planManualItems, rescheduleAppointment, setAppointmentStatus, type Status, STATUSES } from "@/salon/appointments";
import { appointmentBalance, applyDiscount, recordPayment, refundPayment, startOnlinePayment } from "@/salon/payments";
import { depositsLive } from "@/salon/booking";
import { money } from "@/salon/time";
import { queueAppointmentNotice } from "@/salon/notifications";
import { audit } from "@/core/audit";

const actorOf = (ctx: SalonCtx) => ({ userId: ctx.user.userId, label: ctx.user.name });

/** Staff with only "manage own" may only touch appointments entirely in their own column. */
async function assertCanManage(ctx: SalonCtx, db: Db, appointmentId: string, targetStaffId?: string | null) {
  if (ctx.can("diary.manage_all")) return;
  if (!ctx.can("diary.manage_own") || !ctx.staffId) throw new ForbiddenError();
  const other = await db.maybe(`SELECT 1 FROM appointment_items WHERE appointment_id = $1 AND staff_id <> $2`, [appointmentId, ctx.staffId]);
  if (other || (targetStaffId && targetStaffId !== ctx.staffId)) throw new ForbiddenError("You can only change your own appointments.");
}

export async function moveAppointmentAction(appointmentId: string, newStart: number, fromStaffId: string | null, toStaffId: string | null): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    await ctx.db(async (db) => {
      await assertCanManage(ctx, db, appointmentId, toStaffId);
      await rescheduleAppointment(db, appointmentId, { newStart, fromStaffId, toStaffId, actor: actorOf(ctx) });
    });
    revalidatePath("/app/diary");
    return { ok: "Appointment moved." };
  });
}

function parseLocal(date: string, time: string, tz: string) {
  const d = DateTime.fromISO(`${date}T${time}`, { zone: tz });
  if (!d.isValid) throw new UserError("Choose a valid date and time.");
  return d;
}

async function findOrCreateCustomer(db: Db, f: FormData) {
  const id = str(f, "customerId");
  if (id) return id;
  const first = str(f, "newFirstName");
  if (!first) return null; // walk-in without details
  const email = str(f, "newEmail").toLowerCase() || null;
  if (email) {
    const existing = await db.maybe<{ id: string }>(`SELECT id FROM customers WHERE email = $1 AND anonymised_at IS NULL`, [email]);
    if (existing) return existing.id;
  }
  const c = await db.one<{ id: string }>(
    `INSERT INTO customers (salon_id, first_name, last_name, email, phone, source) VALUES (app_salon_id(), $1, $2, $3, $4, $5) RETURNING id`,
    [first, str(f, "newLastName"), email, str(f, "newPhone") || null, bool(f, "walkIn") ? "walk_in" : "salon"],
  );
  return c.id;
}

export async function createAppointmentAction(_: ActionState, f: FormData): Promise<ActionState> {
  let target = "";
  const r = await safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    const services = f.getAll("serviceId").map(String);
    const staff = f.getAll("staffId").map(String);
    const rows = services.map((s, i) => ({ serviceId: s, staffId: staff[i] })).filter((r) => r.serviceId && r.staffId);
    if (rows.length === 0) throw new UserError("Add at least one service.");
    if (!ctx.can("diary.manage_all") && rows.some((r) => r.staffId !== ctx.staffId)) throw new ForbiddenError("You can only book into your own diary.");
    const start = parseLocal(str(f, "date"), str(f, "time"), ctx.salon.timezone);
    const repeatWeeks = Math.max(0, Math.min(int(f, "repeatEvery"), 12));
    const repeatCount = repeatWeeks ? Math.max(1, Math.min(int(f, "repeatCount", 1), 26)) : 1;
    const walkIn = bool(f, "walkIn");

    const result = await ctx.db(async (db) => {
      const customerId = await findOrCreateCustomer(db, f);
      const recurrenceId = repeatCount > 1 ? randomUUID() : null;
      const created: string[] = [];
      const skipped: string[] = [];
      for (let k = 0; k < repeatCount; k++) {
        const s = start.plus({ weeks: k * repeatWeeks });
        try {
          await db.query("SAVEPOINT occ");
          const items = await planManualItems(db, rows, s.toMillis());
          const a = await createAppointment(db, {
            customerId, items, source: walkIn ? "walk_in" : k > 0 ? "recurring" : "salon", status: walkIn ? "arrived" : "booked",
            notes: str(f, "notes") || null, recurrenceId, actor: actorOf(ctx), notify: bool(f, "notify") && !walkIn,
          });
          await db.query("RELEASE SAVEPOINT occ");
          created.push(a.id);
        } catch (e) {
          await db.query("ROLLBACK TO SAVEPOINT occ");
          if (repeatCount === 1 || !(e instanceof UserError)) throw e;
          skipped.push(s.toFormat("d LLL"));
        }
      }
      return { created, skipped };
    });
    target = `/app/appointments/${result.created[0]}${result.skipped.length ? `?skipped=${encodeURIComponent(result.skipped.join(", "))}` : ""}`;
  });
  if (r?.error) return r;
  redirect(target);
}

export async function setStatusAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    const id = str(f, "id");
    const status = str(f, "status") as Status;
    if (!STATUSES.includes(status)) throw new UserError("Unknown status.");
    await ctx.db(async (db) => {
      await assertCanManage(ctx, db, id);
      await setAppointmentStatus(db, id, status, { actor: actorOf(ctx), reason: str(f, "reason") || null, by: "salon", notify: bool(f, "notify") || status !== "cancelled" });
      if (status === "no_show") {
        await db.query(`UPDATE customers SET tags = array_append(tags, 'no-show') WHERE id = (SELECT customer_id FROM appointments WHERE id = $1) AND NOT ('no-show' = ANY(tags))`, [id]);
      }
    });
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Status updated." };
  });
}

export async function rescheduleFormAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    const id = str(f, "id");
    const start = parseLocal(str(f, "date"), str(f, "time"), ctx.salon.timezone);
    const toStaff = str(f, "staffId") || null;
    await ctx.db(async (db) => {
      await assertCanManage(ctx, db, id, toStaff);
      await rescheduleAppointment(db, id, { newStart: start.toMillis(), toStaffId: toStaff, actor: actorOf(ctx), notify: bool(f, "notify") });
    });
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Appointment moved." };
  });
}

export async function updateNotesAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    const id = str(f, "id");
    await ctx.db(async (db) => {
      await assertCanManage(ctx, db, id);
      await db.query(`UPDATE appointments SET notes = NULLIF($2, '') WHERE id = $1`, [id, str(f, "notes")]);
    });
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Notes saved." };
  });
}

export async function takePaymentAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.take", "payments");
    const id = str(f, "id");
    const completeAfter = bool(f, "complete");
    await ctx.db(async (db) => {
      await recordPayment(db, {
        appointmentId: id, method: str(f, "method"), amountPence: pence(f, "amount"), tipPence: pence(f, "tip"),
        kind: (str(f, "kind") || "payment") as "payment", note: str(f, "note") || null, userId: ctx.user.userId, actorLabel: ctx.user.name,
      });
      const bal = await appointmentBalance(db, id);
      if (completeAfter && bal.outstanding === 0) {
        const a = await db.one<{ status: Status }>(`SELECT status FROM appointments WHERE id = $1`, [id]);
        if (a.status !== "completed") await setAppointmentStatus(db, id, "completed", { actor: actorOf(ctx) });
      }
      if (bool(f, "receipt")) await queueAppointmentNotice(db, id, "payment_receipt", { extra: { amount: str(f, "amount") ? `£${str(f, "amount")}` : "" } });
    });
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Payment recorded." };
  });
}

/** Create a secure card payment link for what's left to pay, and send it to the client. */
export async function paymentLinkAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.take", "payments");
    if (!depositsLive(ctx.salon)) throw new UserError("Set up card payments in Settings first.");
    const id = str(f, "id");
    const url = await ctx.db(async (db) => {
      const bal = await appointmentBalance(db, id);
      if (bal.outstanding <= 0) throw new UserError("Nothing left to pay.");
      const a = await db.one<{ manage_token: string; email: string | null; phone: string | null; customer_id: string | null }>(
        `SELECT a.manage_token, c.email, c.phone, a.customer_id FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = $1`, [id]);
      if (!a.customer_id) throw new UserError("Add a client to this appointment first.");
      await db.query(`UPDATE payments SET status = 'cancelled' WHERE appointment_id = $1 AND status = 'pending' AND kind = 'payment'`, [id]);
      const link = await startOnlinePayment(db, {
        appointmentId: id, amountPence: bal.outstanding, kind: "payment", salonName: ctx.salon.name, currency: ctx.salon.currency,
        stripeAccountId: ctx.salon.stripe_account_id, customerEmail: a.email, returnPath: `/manage/${a.manage_token}`,
      });
      if (bool(f, "send")) await queueAppointmentNotice(db, id, "payment_request", { extra: { pay_url: link, amount: money(bal.outstanding, ctx.salon.currency) } });
      await logEvent(db, id, actorOf(ctx), "payment_link", { amount: bal.outstanding });
      return link;
    });
    revalidatePath(`/app/appointments/${id}`);
    return { ok: `${bool(f, "send") ? "Payment link sent to the client. " : ""}Link: ${url}` };
  });
}

export async function discountAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.take", "payments");
    const id = str(f, "id");
    await ctx.db((db) => applyDiscount(db, id, pence(f, "discount"), actorOf(ctx)));
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Discount applied." };
  });
}

export async function refundAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.refund", "payments");
    await ctx.db(async (db) => {
      await refundPayment(db, str(f, "paymentId"), pence(f, "amount"), actorOf(ctx));
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "payment.refund", entityId: str(f, "paymentId") });
    });
    revalidatePath(`/app/appointments/${str(f, "id")}`);
    return { ok: "Refund recorded." };
  });
}

export async function addTimeOffAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    const staffId = str(f, "staffId");
    if (!ctx.can("staff.manage") && staffId !== ctx.staffId) throw new ForbiddenError();
    const s = parseLocal(str(f, "date"), str(f, "from"), ctx.salon.timezone);
    const e = parseLocal(str(f, "endDate") || str(f, "date"), str(f, "to"), ctx.salon.timezone);
    if (e <= s) throw new UserError("End must be after start.");
    const kind = str(f, "kind");
    if (!["holiday", "sick", "break", "blocked", "training"].includes(kind)) throw new UserError("Choose a type.");
    // staff requesting holiday for themselves → needs approval; managers approve directly
    const status = ctx.can("staff.manage") ? "approved" : kind === "holiday" ? "requested" : "approved";
    await ctx.db((db) => db.query(
      `INSERT INTO staff_time_off (salon_id, staff_id, kind, starts_at, ends_at, reason, status, created_by) VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7)`,
      [staffId, kind, s.toJSDate(), e.toJSDate(), str(f, "reason") || null, status, ctx.user.userId],
    ));
    revalidatePath("/app/diary");
    return { ok: status === "requested" ? "Holiday requested. A manager will approve it." : "Saved." };
  });
}

export async function deleteTimeOffAction(id: string): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_own", "diary");
    await ctx.db((db) => db.query(`DELETE FROM staff_time_off WHERE id = $1 AND ($2::boolean OR staff_id = $3)`, [id, ctx.can("staff.manage"), ctx.staffId]));
    revalidatePath("/app/diary");
    return { ok: "Removed." };
  });
}
