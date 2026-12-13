import { randomInt } from "node:crypto";
import { type Db, isExclusionViolation, isUniqueViolation } from "@/core/db";
import { UserError, NotFoundError } from "@/core/errors";
import { busySegments, type PlannedItem } from "./availability";
import { cancelQueued, queueAppointmentNotice, queueReviewRequest, scheduleBookingMessages } from "./notifications";

export const STATUSES = ["pending_payment", "booked", "confirmed", "arrived", "in_progress", "completed", "cancelled", "no_show"] as const;
export type Status = (typeof STATUSES)[number];
export const ACTIVE_STATUSES: Status[] = ["pending_payment", "booked", "confirmed", "arrived", "in_progress", "completed"];

export const STATUS_LABEL: Record<Status, string> = {
  pending_payment: "Awaiting deposit",
  booked: "Booked",
  confirmed: "Confirmed",
  arrived: "Arrived",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};

const MIN = 60_000;
const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newRef() {
  let s = "";
  for (let i = 0; i < 6; i++) s += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
  return s;
}

export type Actor = { userId: string | null; label: string };

export async function logEvent(db: Db, appointmentId: string, actor: Actor, action: string, data?: unknown) {
  await db.query(
    `INSERT INTO appointment_events (salon_id, appointment_id, actor_user_id, actor_label, action, data) VALUES (app_salon_id(), $1, $2, $3, $4, $5)`,
    [appointmentId, actor.userId, actor.label, action, data ? JSON.stringify(data) : null],
  );
}

async function insertBusy(db: Db, itemId: string, staffId: string, segs: [number, number][]) {
  for (const [s, e] of segs) {
    await db.query(
      `INSERT INTO staff_busy (salon_id, staff_id, item_id, during) VALUES (app_salon_id(), $1, $2, tstzrange($3, $4))`,
      [staffId, itemId, new Date(s), new Date(e)],
    );
  }
}

/** Build planned items for salon-entered bookings: explicit staff and start per service. */
export async function planManualItems(
  db: Db,
  rows: { serviceId: string; staffId: string; start?: number }[],
  firstStart: number,
): Promise<PlannedItem[]> {
  const out: PlannedItem[] = [];
  let cursor = firstStart;
  for (const r of rows) {
    const svc = await db.maybe<{ id: string; name: string; active_min: number; processing_min: number; finish_min: number; buffer_min: number; price_pence: number; vat_rate_bp: number }>(
      `SELECT id, name, active_min, processing_min, finish_min, buffer_min, price_pence, vat_rate_bp FROM services WHERE id = $1 AND active`, [r.serviceId],
    );
    if (!svc) throw new UserError("One of the selected services is no longer available.");
    const link = await db.maybe<{ price_pence: number | null; active_min: number | null }>(
      `SELECT price_pence, active_min FROM staff_services WHERE staff_id = $1 AND service_id = $2`, [r.staffId, r.serviceId],
    );
    if (!link) throw new UserError(`The selected team member doesn't offer ${svc.name}.`);
    const t = { active_min: link.active_min ?? svc.active_min, processing_min: svc.processing_min, finish_min: svc.finish_min, buffer_min: svc.buffer_min };
    const start = r.start ?? cursor;
    const end = start + (t.active_min + t.processing_min + t.finish_min) * MIN;
    out.push({
      serviceId: svc.id, serviceName: svc.name, staffId: r.staffId, start, end, busy: busySegments(start, t), ...t,
      price_pence: link.price_pence ?? svc.price_pence, vat_rate_bp: svc.vat_rate_bp,
    });
    cursor = end;
  }
  return out;
}

export type CreateInput = {
  customerId: string | null;
  items: PlannedItem[];
  source: "salon" | "online" | "walk_in" | "recurring";
  status?: Status;
  notes?: string | null;
  customerNotes?: string | null;
  depositPence?: number;
  holdMinutes?: number;
  recurrenceId?: string | null;
  actor: Actor;
  notify?: boolean;
};

/**
 * Create an appointment with its service items and the staff busy ranges. The database's exclusion
 * constraint on staff_busy makes double-booking impossible even under concurrent requests.
 */
export async function createAppointment(db: Db, input: CreateInput) {
  if (input.items.length === 0) throw new UserError("Choose at least one service.");
  const start = Math.min(...input.items.map((i) => i.start));
  const end = Math.max(...input.items.map((i) => i.end));
  const total = input.items.reduce((s, i) => s + i.price_pence, 0);
  const status = input.status ?? "booked";

  await db.query("SAVEPOINT create_appt");
  try {
    let appt: { id: string; ref: string } | null = null;
    for (let attempt = 0; attempt < 5 && !appt; attempt++) {
      try {
        await db.query("SAVEPOINT ref_try");
        appt = await db.one<{ id: string; ref: string }>(
          `INSERT INTO appointments (salon_id, location_id, customer_id, ref, status, source, starts_at, ends_at, notes, customer_notes,
             total_pence, deposit_pence, hold_expires_at, recurrence_id, created_by)
           VALUES (app_salon_id(), (SELECT id FROM locations WHERE active ORDER BY created_at LIMIT 1), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
             CASE WHEN $11::int > 0 THEN now() + ($11::int * interval '1 minute') END, $12, $13)
           RETURNING id, ref`,
          [input.customerId, newRef(), status, input.source, new Date(start), new Date(end), input.notes ?? null, input.customerNotes ?? null,
            total, input.depositPence ?? 0, input.holdMinutes ?? 0, input.recurrenceId ?? null, input.actor.userId],
        );
        await db.query("RELEASE SAVEPOINT ref_try");
      } catch (e) {
        await db.query("ROLLBACK TO SAVEPOINT ref_try");
        if (!isUniqueViolation(e)) throw e;
      }
    }
    if (!appt) throw new Error("Could not allocate booking reference");

    let sort = 0;
    for (const it of input.items) {
      const item = await db.one<{ id: string }>(
        `INSERT INTO appointment_items (salon_id, appointment_id, service_id, staff_id, service_name, starts_at, ends_at,
           active_min, processing_min, finish_min, buffer_min, price_pence, vat_rate_bp, sort)
         VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [appt.id, it.serviceId, it.staffId, it.serviceName, new Date(it.start), new Date(it.end), it.active_min, it.processing_min,
          it.finish_min, it.buffer_min, it.price_pence, it.vat_rate_bp, sort++],
      );
      await insertBusy(db, item.id, it.staffId, it.busy);
    }
    await db.query("RELEASE SAVEPOINT create_appt");
    await logEvent(db, appt.id, input.actor, "created", { status, source: input.source, start: new Date(start) });
    if (status !== "pending_payment" && input.notify !== false) await scheduleBookingMessages(db, appt.id, { confirm: true });
    return appt;
  } catch (e) {
    await db.query("ROLLBACK TO SAVEPOINT create_appt").catch(() => {});
    if (isExclusionViolation(e)) throw new UserError("That time is no longer available. Please choose another time.", "slot_taken");
    throw e;
  }
}

/** Move an appointment (all items keep their relative timing). Optionally reassign staff. */
export async function rescheduleAppointment(
  db: Db,
  appointmentId: string,
  opts: { newStart: number; fromStaffId?: string | null; toStaffId?: string | null; actor: Actor; notify?: boolean },
) {
  const appt = await db.maybe<{ id: string; starts_at: Date; status: Status }>(
    `SELECT id, starts_at, status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId],
  );
  if (!appt) throw new NotFoundError("Appointment");
  if (["cancelled", "no_show", "completed"].includes(appt.status)) throw new UserError("This appointment can no longer be moved.");
  const delta = opts.newStart - appt.starts_at.getTime();
  const items = await db.query<{ id: string; staff_id: string; service_id: string | null; starts_at: Date; ends_at: Date; active_min: number; processing_min: number; finish_min: number; buffer_min: number }>(
    `SELECT id, staff_id, service_id, starts_at, ends_at, active_min, processing_min, finish_min, buffer_min FROM appointment_items WHERE appointment_id = $1`,
    [appointmentId],
  );
  await db.query("SAVEPOINT resched");
  try {
    await db.query(`DELETE FROM staff_busy WHERE item_id = ANY($1::uuid[])`, [items.map((i) => i.id)]);
    for (const it of items) {
      let staffId = it.staff_id;
      if (opts.toStaffId && opts.toStaffId !== it.staff_id && (!opts.fromStaffId || opts.fromStaffId === it.staff_id)) {
        if (it.service_id) {
          const ok = await db.maybe(`SELECT 1 FROM staff_services WHERE staff_id = $1 AND service_id = $2`, [opts.toStaffId, it.service_id]);
          if (!ok) throw new UserError("That team member doesn't offer this service.");
        }
        staffId = opts.toStaffId;
      }
      const s = it.starts_at.getTime() + delta;
      await db.query(`UPDATE appointment_items SET starts_at = $2, ends_at = $3, staff_id = $4 WHERE id = $1`, [it.id, new Date(s), new Date(it.ends_at.getTime() + delta), staffId]);
      await insertBusy(db, it.id, staffId, busySegments(s, it));
    }
    await db.query(`UPDATE appointments SET starts_at = starts_at + $2 * interval '1 millisecond', ends_at = ends_at + $2 * interval '1 millisecond' WHERE id = $1`, [appointmentId, delta]);
    await db.query("RELEASE SAVEPOINT resched");
  } catch (e) {
    await db.query("ROLLBACK TO SAVEPOINT resched").catch(() => {});
    if (isExclusionViolation(e)) throw new UserError("That clashes with another appointment.", "slot_taken");
    throw e;
  }
  await logEvent(db, appointmentId, opts.actor, "rescheduled", { from: appt.starts_at, to: new Date(opts.newStart), toStaffId: opts.toStaffId ?? undefined });
  if (appt.status !== "pending_payment") {
    await cancelQueued(db, appointmentId, ["booking_reminder"]);
    if (opts.notify !== false && delta !== 0) await queueAppointmentNotice(db, appointmentId, "booking_rescheduled");
    await scheduleBookingMessages(db, appointmentId, { confirm: false });
  }
}

const TRANSITIONS: Record<Status, Status[]> = {
  pending_payment: ["booked", "cancelled"],
  booked: ["confirmed", "arrived", "in_progress", "completed", "cancelled", "no_show"],
  confirmed: ["booked", "arrived", "in_progress", "completed", "cancelled", "no_show"],
  arrived: ["in_progress", "completed", "cancelled", "no_show", "booked"],
  in_progress: ["completed", "arrived"],
  completed: ["in_progress"],
  cancelled: [],
  no_show: ["booked"],
};

export async function setAppointmentStatus(
  db: Db,
  appointmentId: string,
  next: Status,
  opts: { actor: Actor; reason?: string | null; by?: "salon" | "customer" | "system"; notify?: boolean },
) {
  const appt = await db.maybe<{ status: Status }>(`SELECT status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId]);
  if (!appt) throw new NotFoundError("Appointment");
  if (appt.status === next) return;
  if (!TRANSITIONS[appt.status].includes(next)) {
    throw new UserError(`Can't change an appointment from "${STATUS_LABEL[appt.status]}" to "${STATUS_LABEL[next]}".`);
  }
  if (next === "cancelled") {
    await db.query(`DELETE FROM staff_busy WHERE item_id IN (SELECT id FROM appointment_items WHERE appointment_id = $1)`, [appointmentId]);
    await db.query(
      `UPDATE appointments SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, cancelled_by = $3, hold_expires_at = NULL WHERE id = $1`,
      [appointmentId, opts.reason ?? null, opts.by ?? "salon"],
    );
    await cancelQueued(db, appointmentId);
    if (opts.notify !== false && appt.status !== "pending_payment") await queueAppointmentNotice(db, appointmentId, "booking_cancelled");
  } else if (next === "no_show") {
    // the slot is in the past or now: free it so staff can take a walk-in
    await db.query(`DELETE FROM staff_busy WHERE item_id IN (SELECT id FROM appointment_items WHERE appointment_id = $1)`, [appointmentId]);
    await db.query(`UPDATE appointments SET status = 'no_show' WHERE id = $1`, [appointmentId]);
    await cancelQueued(db, appointmentId);
  } else if (appt.status === "no_show" && next === "booked") {
    const items = await db.query<{ id: string; staff_id: string; starts_at: Date; active_min: number; processing_min: number; finish_min: number; buffer_min: number }>(
      `SELECT id, staff_id, starts_at, active_min, processing_min, finish_min, buffer_min FROM appointment_items WHERE appointment_id = $1`, [appointmentId],
    );
    await db.query("SAVEPOINT restore");
    try {
      for (const it of items) await insertBusy(db, it.id, it.staff_id, busySegments(it.starts_at.getTime(), it));
      await db.query("RELEASE SAVEPOINT restore");
    } catch (e) {
      await db.query("ROLLBACK TO SAVEPOINT restore");
      if (isExclusionViolation(e)) throw new UserError("That time has since been booked by someone else.");
      throw e;
    }
    await db.query(`UPDATE appointments SET status = 'booked' WHERE id = $1`, [appointmentId]);
  } else {
    await db.query(`UPDATE appointments SET status = $2, hold_expires_at = NULL WHERE id = $1`, [appointmentId, next]);
    if (appt.status === "pending_payment" && next === "booked") await scheduleBookingMessages(db, appointmentId, { confirm: true });
    if (next === "completed" && opts.notify !== false) await queueReviewRequest(db, appointmentId);
  }
  await logEvent(db, appointmentId, opts.actor, `status:${next}`, opts.reason ? { reason: opts.reason } : undefined);
}

export async function appointmentDetail(db: Db, id: string) {
  const a = await db.maybe<{
    id: string; ref: string; status: Status; source: string; starts_at: Date; ends_at: Date; notes: string | null; customer_notes: string | null;
    total_pence: number; discount_pence: number; deposit_pence: number; customer_id: string | null; cancel_reason: string | null; manage_token: string;
    first_name: string | null; last_name: string | null; email: string | null; phone: string | null; allergies: string | null; customer_note: string | null;
  }>(
    `SELECT a.*, c.first_name, c.last_name, c.email, c.phone, c.allergies, c.notes AS customer_note
       FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = $1`, [id],
  );
  if (!a) return null;
  const items = await db.query<{ id: string; service_id: string | null; service_name: string; staff_id: string; staff_name: string; starts_at: Date; ends_at: Date; price_pence: number; processing_min: number; active_min: number; finish_min: number }>(
    `SELECT i.id, i.service_id, i.service_name, i.staff_id, s.display_name AS staff_name, i.starts_at, i.ends_at, i.price_pence, i.processing_min, i.active_min, i.finish_min
       FROM appointment_items i JOIN staff s ON s.id = i.staff_id WHERE i.appointment_id = $1 ORDER BY i.sort`, [id],
  );
  const payments = await db.query<{ id: string; kind: string; method: string; amount_pence: number; tip_pence: number; status: string; created_at: Date; note: string | null; provider: string | null; refund_of: string | null }>(
    `SELECT id, kind, method, amount_pence, tip_pence, status, created_at, note, provider, refund_of FROM payments WHERE appointment_id = $1 ORDER BY created_at`, [id],
  );
  const events = await db.query<{ action: string; actor_label: string | null; created_at: Date; data: unknown }>(
    `SELECT action, actor_label, created_at, data FROM appointment_events WHERE appointment_id = $1 ORDER BY created_at`, [id],
  );
  return { ...a, items, payments, events };
}
