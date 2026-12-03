import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePools, system, withTenant } from "@/core/db";
import { busySegments, computeSlots, type ServiceTiming } from "@/salon/availability";
import { createAppointment, planManualItems, rescheduleAppointment, setAppointmentStatus } from "@/salon/appointments";
import { availableSlots, createOnlineBooking, customerCancel, depositFor } from "@/salon/booking";
import { appointmentBalance, completeOnlinePayment, expireUnpaidHolds, recordPayment, refundPayment } from "@/salon/payments";
import { deliverDueNotifications } from "@/salon/notifications";
import { createStaff } from "@/salon/staff";
import { anonymiseCustomer, exportCustomer } from "@/salon/customers";
import { at, makeSalon, nextWeekday, resetDb } from "./helpers";

const actor = { userId: null, label: "test" };
let S: Awaited<ReturnType<typeof makeSalon>>;
beforeAll(async () => {
  await resetDb();
  S = await makeSalon("Gamma");
});
afterAll(closePools);

describe("availability engine (pure)", () => {
  const MIN = 60_000;
  const svc = (over: Partial<ServiceTiming> = {}): ServiceTiming => ({
    id: "s1", name: "Cut", active_min: 30, processing_min: 0, finish_min: 0, buffer_min: 0, price_pence: 1000, vat_rate_bp: 2000,
    staff: new Map([["A", { price_pence: null, active_min: null }]]), ...over,
  });
  const day0 = Date.UTC(2030, 0, 1, 9);
  it("processing time leaves staff free", () => {
    expect(busySegments(0, { active_min: 30, processing_min: 35, finish_min: 30, buffer_min: 0 })).toEqual([[0, 30 * MIN], [65 * MIN, 95 * MIN]]);
    expect(busySegments(0, { active_min: 30, processing_min: 0, finish_min: 0, buffer_min: 10 })).toEqual([[0, 40 * MIN]]);
  });
  it("respects working hours and busy blocks", () => {
    const slots = computeSlots({
      services: [svc()], preferredStaffId: null,
      working: new Map([["A", [[day0, day0 + 120 * MIN]]]]),
      busy: new Map([["A", [[day0 + 30 * MIN, day0 + 60 * MIN]]]]),
      candidates: [0, 15, 30, 45, 60, 75, 90, 105].map((m) => day0 + m * MIN),
    });
    expect(slots.map((s) => (s.start - day0) / MIN)).toEqual([0, 60, 75, 90]);
  });
  it("assigns the least busy qualified staff when 'any' is chosen", () => {
    const s = svc({ staff: new Map([["A", { price_pence: null, active_min: null }], ["B", { price_pence: 2000, active_min: null }]]) });
    const [slot] = computeSlots({
      services: [s], preferredStaffId: null, working: new Map([["A", [[day0, day0 + 600 * MIN]]], ["B", [[day0, day0 + 600 * MIN]]]]),
      busy: new Map(), load: new Map([["A", 120]]), candidates: [day0],
    });
    expect(slot.items[0].staffId).toBe("B");
    expect(slot.items[0].price_pence).toBe(2000);
  });
  it("deposit rules", () => {
    expect(depositFor([{ price_pence: 5000, deposit_type: "percent", deposit_value: 20 }], 0, false)).toBe(1000);
    expect(depositFor([{ price_pence: 5000, deposit_type: "fixed", deposit_value: 1500 }, { price_pence: 2000, deposit_type: "none", deposit_value: 0 }], 50, true)).toBe(3500);
    expect(depositFor([{ price_pence: 3000, deposit_type: "full", deposit_value: 0 }], 0, false)).toBe(3000);
  });
});

describe("diary & double-booking prevention", () => {
  it("blocks overlapping bookings for the same staff member at the database level", async () => {
    const day = nextWeekday(5);
    await withTenant(S.salonId, null, async (db) => {
      const items = await planManualItems(db, [{ serviceId: S.svc("Cut & finish"), staffId: S.staffId }], at(day, "10:00"));
      await createAppointment(db, { customerId: null, items, source: "salon", actor });
    });
    await expect(withTenant(S.salonId, null, async (db) => {
      const items = await planManualItems(db, [{ serviceId: S.svc("Blow dry"), staffId: S.staffId }], at(day, "10:30"));
      await createAppointment(db, { customerId: null, items, source: "salon", actor });
    })).rejects.toThrow(/no longer available/);
  });

  it("allows another client during colour processing time, but not into the finish", async () => {
    const day = nextWeekday(6);
    await withTenant(S.salonId, null, async (db) => {
      const items = await planManualItems(db, [{ serviceId: S.svc("Full head colour"), staffId: S.staffId }], at(day, "10:00"));
      await createAppointment(db, { customerId: null, items, source: "salon", actor });
      // 10:30-11:05 is processing → a 30 min blow dry at 10:30 fits
      const ok = await planManualItems(db, [{ serviceId: S.svc("Blow dry"), staffId: S.staffId }], at(day, "10:30"));
      await createAppointment(db, { customerId: null, items: ok, source: "salon", actor });
    });
    await expect(withTenant(S.salonId, null, async (db) => {
      const clash = await planManualItems(db, [{ serviceId: S.svc("Cut & finish"), staffId: S.staffId }], at(day, "11:00")); // runs into finish at 11:05
      await createAppointment(db, { customerId: null, items: clash, source: "salon", actor });
    })).rejects.toThrow(/no longer available/);
  });

  it("cancelling frees the slot and rescheduling into a clash is refused", async () => {
    const day = nextWeekday(7);
    const ids = await withTenant(S.salonId, null, async (db) => {
      const a = await createAppointment(db, { customerId: null, items: await planManualItems(db, [{ serviceId: S.svc("Gents cut"), staffId: S.staffId }], at(day, "09:00")), source: "salon", actor });
      const b = await createAppointment(db, { customerId: null, items: await planManualItems(db, [{ serviceId: S.svc("Gents cut"), staffId: S.staffId }], at(day, "12:00")), source: "salon", actor });
      return { a: a.id, b: b.id };
    });
    await expect(withTenant(S.salonId, null, (db) => rescheduleAppointment(db, ids.b, { newStart: at(day, "09:15"), actor }))).rejects.toThrow(/clashes/);
    await withTenant(S.salonId, null, (db) => setAppointmentStatus(db, ids.a, "cancelled", { actor }));
    await withTenant(S.salonId, null, (db) => rescheduleAppointment(db, ids.b, { newStart: at(day, "09:15"), actor }));
    const b = await withTenant(S.salonId, null, (db) => db.one<{ starts_at: Date }>(`SELECT starts_at FROM appointments WHERE id = $1`, [ids.b]));
    expect(b.starts_at.getTime()).toBe(at(day, "09:15"));
    const events = await withTenant(S.salonId, null, (db) => db.query<{ action: string }>(`SELECT action FROM appointment_events WHERE appointment_id = $1`, [ids.b]));
    expect(events.map((e) => e.action)).toEqual(["created", "rescheduled"]);
  });

  it("concurrent bookings of the same slot: exactly one wins", async () => {
    const day = nextWeekday(8);
    const attempt = () => withTenant(S.salonId, null, async (db) => {
      const items = await planManualItems(db, [{ serviceId: S.svc("Gents cut"), staffId: S.staffId }], at(day, "15:00"));
      return createAppointment(db, { customerId: null, items, source: "salon", actor });
    });
    const results = await Promise.allSettled([attempt(), attempt(), attempt(), attempt()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("online booking end to end", () => {
  it("offers slots, takes a deposit, confirms on payment and notifies", async () => {
    const day = nextWeekday(9);
    const date = day.toISODate()!;
    const colour = S.svc("Full head colour");
    const slots = await availableSlots(S.salonId, { date, serviceIds: [colour], staffId: null });
    expect(slots.length).toBeGreaterThan(5);
    const res = await createOnlineBooking(S.salonId, {
      serviceIds: [colour], staffId: null, start: slots[0].start, firstName: "Cara", lastName: "Client", email: "cara@example.com",
      phone: "07700 900123", acceptPolicy: true,
    }, { returnBase: "" });
    expect(res.deposit).toBe(2000);
    expect(res.payUrl).toMatch(/\/pay\/test\//);
    const appt = await withTenant(S.salonId, null, (db) => db.one<{ id: string; status: string }>(`SELECT id, status FROM appointments WHERE ref = $1`, [res.ref]));
    expect(appt.status).toBe("pending_payment");
    // the held slot is no longer offered
    const after = await availableSlots(S.salonId, { date, serviceIds: [colour], staffId: null });
    expect(after.find((s) => s.start === slots[0].start)).toBeUndefined();

    const pay = await withTenant(S.salonId, null, (db) => db.one<{ id: string }>(`SELECT id FROM payments WHERE appointment_id = $1`, [appt.id]));
    await completeOnlinePayment(pay.id, "pi_test");
    await completeOnlinePayment(pay.id, "pi_test"); // idempotent
    const booked = await withTenant(S.salonId, null, (db) => db.one<{ status: string }>(`SELECT status FROM appointments WHERE id = $1`, [appt.id]));
    expect(booked.status).toBe("booked");
    const bal = await withTenant(S.salonId, null, (db) => appointmentBalance(db, appt.id));
    expect(bal).toMatchObject({ due: 7500, paid: 2000, outstanding: 5500 });

    const notes = await withTenant(S.salonId, null, (db) => db.query<{ key: string; channel: string }>(`SELECT key, channel FROM notifications WHERE appointment_id = $1 ORDER BY key`, [appt.id]));
    expect(notes.map((n) => n.key)).toEqual(expect.arrayContaining(["booking_confirmed", "booking_reminder", "payment_receipt"]));
    const sent = await deliverDueNotifications();
    expect(sent).toBeGreaterThan(0);

    // checkout: split payment, then refund
    await withTenant(S.salonId, null, async (db) => {
      const owner = await db.one<{ user_id: string }>(`SELECT user_id FROM memberships LIMIT 1`);
      await recordPayment(db, { appointmentId: appt.id, method: "cash", amountPence: 2500, userId: owner.user_id, actorLabel: "Owner" });
      await recordPayment(db, { appointmentId: appt.id, method: "card_terminal", amountPence: 3000, userId: owner.user_id, actorLabel: "Owner" });
      await expect(recordPayment(db, { appointmentId: appt.id, method: "cash", amountPence: 1, userId: owner.user_id, actorLabel: "Owner" })).rejects.toThrow(/more than/);
      expect((await appointmentBalance(db, appt.id)).outstanding).toBe(0);
      const cash = await db.one<{ id: string }>(`SELECT id FROM payments WHERE method = 'cash' AND appointment_id = $1`, [appt.id]);
      await refundPayment(db, cash.id, 500, { userId: owner.user_id, label: "Owner" });
      expect((await appointmentBalance(db, appt.id)).outstanding).toBe(500);
    });
  });

  it("unpaid holds expire and release the slot", async () => {
    const day = nextWeekday(10);
    const colour = S.svc("Full head colour");
    const [slot] = await availableSlots(S.salonId, { date: day.toISODate()!, serviceIds: [colour], staffId: null });
    const res = await createOnlineBooking(S.salonId, {
      serviceIds: [colour], staffId: null, start: slot.start, firstName: "Dee", email: "dee@example.com", phone: "07700900124", acceptPolicy: true,
    }, { returnBase: "" });
    await system.query(`UPDATE appointments SET hold_expires_at = now() - interval '1 minute' WHERE ref = $1`, [res.ref]);
    expect(await expireUnpaidHolds()).toBe(1);
    const again = await availableSlots(S.salonId, { date: day.toISODate()!, serviceIds: [colour], staffId: null });
    expect(again[0].start).toBe(slot.start);
  });

  it("customers can cancel within policy; returning customers are matched by email", async () => {
    const day = nextWeekday(11);
    const cut = S.svc("Gents cut");
    const [slot] = await availableSlots(S.salonId, { date: day.toISODate()!, serviceIds: [cut], staffId: S.staffId });
    const res = await createOnlineBooking(S.salonId, {
      serviceIds: [cut], staffId: S.staffId, start: slot.start, firstName: "Cara", email: "CARA@example.com", phone: "07700900123", acceptPolicy: true,
    }, { returnBase: "" });
    expect(res.payUrl).toBeNull();
    const n = await withTenant(S.salonId, null, (db) => db.one<{ n: number }>(`SELECT count(*)::int AS n FROM customers WHERE email = 'cara@example.com'`));
    expect(n.n).toBe(1);
    const a = await withTenant(S.salonId, null, (db) => db.one<{ id: string }>(`SELECT id FROM appointments WHERE ref = $1`, [res.ref]));
    await customerCancel(S.salonId, a.id, "Can't make it");
    const st = await withTenant(S.salonId, null, (db) => db.one<{ status: string; cancelled_by: string }>(`SELECT status, cancelled_by FROM appointments WHERE id = $1`, [a.id]));
    expect(st).toEqual({ status: "cancelled", cancelled_by: "customer" });
  });

  it("rejects times outside opening hours or in the past", async () => {
    const day = nextWeekday(12);
    await expect(createOnlineBooking(S.salonId, {
      serviceIds: [S.svc("Gents cut")], staffId: null, start: at(day, "22:00"), firstName: "N", email: "n@example.com", phone: "07700900125", acceptPolicy: true,
    }, { returnBase: "" })).rejects.toThrow(/taken|choose another/);
    await expect(createOnlineBooking(S.salonId, {
      serviceIds: [S.svc("Gents cut")], staffId: null, start: Date.now() - 3600_000, firstName: "N", email: "n@example.com", phone: "07700900125", acceptPolicy: true,
    }, { returnBase: "" })).rejects.toThrow(/can't be booked/);
  });
});

describe("plans and GDPR", () => {
  it("enforces plan staff limits", async () => {
    const solo = await makeSalon("Solo", "solo");
    await expect(withTenant(solo.salonId, null, (db) => createStaff(db, {
      display_name: "Extra", email: null, phone: null, title: null, bio: null, color: "#123456", employment: "employed", bookable: true,
    }, 1))).rejects.toThrow(/up to 1 team member/);
  });

  it("exports and anonymises a customer", async () => {
    const c = await withTenant(S.salonId, null, (db) => db.one<{ id: string }>(`SELECT id FROM customers WHERE email = 'cara@example.com'`));
    const data = await withTenant(S.salonId, null, (db) => exportCustomer(db, c.id));
    expect(data.appointments.length).toBeGreaterThan(0);
    await withTenant(S.salonId, null, (db) => anonymiseCustomer(db, c.id));
    const after = await withTenant(S.salonId, null, (db) => db.one<{ email: string | null; first_name: string }>(`SELECT email, first_name FROM customers WHERE id = $1`, [c.id]));
    expect(after).toEqual({ email: null, first_name: "Deleted" });
    const pay = await withTenant(S.salonId, null, (db) => db.one<{ n: number }>(`SELECT count(*)::int AS n FROM payments WHERE customer_id = $1`, [c.id]));
    expect(pay.n).toBeGreaterThan(0); // financial records retained
  });
});
