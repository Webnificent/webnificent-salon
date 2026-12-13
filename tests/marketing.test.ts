import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePools, system, withTenant } from "@/core/db";
import { createAppointment, planManualItems } from "@/salon/appointments";
import { availableSlots, createOnlineBooking } from "@/salon/booking";
import { appointmentBalance } from "@/salon/payments";
import { audienceCount, offerDiscount, runMarketingAutomations, sendCampaign, unsubscribe, unsubscribeToken, verifyUnsubscribeToken, type Offer } from "@/salon/marketing";
import { at, makeSalon, nextWeekday, resetDb } from "./helpers";

const actor = { userId: null, label: "test" };
let S: Awaited<ReturnType<typeof makeSalon>>;
beforeAll(async () => {
  await resetDb();
  S = await makeSalon("Promo", "business");
});
afterAll(closePools);

const offer = (o: Partial<Offer>): Offer => ({ id: "x", code: "TEST", description: null, kind: "percent", value: 20, min_spend_pence: 0, starts_on: null, ends_on: null, max_uses: null, uses: 0, new_clients_only: false, active: true, ...o });

describe("marketing", () => {
  it("offer rules", () => {
    expect(offerDiscount(offer({}), 5000, false, "2030-01-01")).toEqual({ pence: 1000 });
    expect(offerDiscount(offer({ kind: "fixed", value: 9000 }), 5000, false, "2030-01-01")).toEqual({ pence: 5000 });
    expect(offerDiscount(offer({ ends_on: "2029-12-31" }), 5000, false, "2030-01-01")).toHaveProperty("error");
    expect(offerDiscount(offer({ max_uses: 3, uses: 3 }), 5000, false, "2030-01-01")).toHaveProperty("error");
    expect(offerDiscount(offer({ new_clients_only: true }), 5000, false, "2030-01-01")).toHaveProperty("error");
    expect(offerDiscount(offer({ min_spend_pence: 6000 }), 5000, true, "2030-01-01")).toHaveProperty("error");
  });

  it("an offer code takes money off an online booking", async () => {
    await withTenant(S.salonId, null, (db) => db.query(`INSERT INTO offers (salon_id, code, kind, value) VALUES (app_salon_id(), 'WELCOME10', 'percent', 10)`));
    const day = nextWeekday(7);
    const svc = S.svc("Cut & finish");
    const slots = await availableSlots(S.salonId, { date: day.toISODate()!, serviceIds: [svc], staffId: null });
    const base = { serviceIds: [svc], staffId: null, start: slots[0].start, firstName: "Ola", email: "ola@example.com", phone: "07700 900111", acceptPolicy: true as const };
    await expect(createOnlineBooking(S.salonId, { ...base, offerCode: "NOPE1" }, { returnBase: "" })).rejects.toThrow(/recognised/);
    const r = await createOnlineBooking(S.salonId, { ...base, offerCode: "welcome10" }, { returnBase: "" });
    await withTenant(S.salonId, null, async (db) => {
      const a = await db.one<{ id: string; total_pence: number; discount_pence: number }>(`SELECT id, total_pence, discount_pence FROM appointments WHERE ref = $1`, [r.ref]);
      expect(a.discount_pence).toBe(Math.round(a.total_pence / 10));
      expect((await appointmentBalance(db, a.id)).due).toBe(a.total_pence - a.discount_pence);
      expect((await db.one<{ uses: number }>(`SELECT uses FROM offers WHERE code = 'WELCOME10'`)).uses).toBe(1);
    });
  });

  it("campaigns only reach opted-in clients, and unsubscribing works", async () => {
    const ids = await withTenant(S.salonId, null, async (db) => {
      const yes = await db.one<{ id: string }>(`INSERT INTO customers (salon_id, first_name, email, accepts_email_marketing) VALUES (app_salon_id(), 'Yes', 'yes@example.com', true) RETURNING id`);
      await db.query(`INSERT INTO customers (salon_id, first_name, email, accepts_email_marketing) VALUES (app_salon_id(), 'No', 'no@example.com', false)`);
      return { yes: yes.id };
    });
    const before = await withTenant(S.salonId, null, (db) => audienceCount(db, "email", "all"));
    const sent = await withTenant(S.salonId, null, async (db) => {
      const c = await db.one<{ id: string }>(`INSERT INTO campaigns (salon_id, name, channel, audience, subject, body) VALUES (app_salon_id(), 'Test', 'email', 'all', 'Hi {{first_name}}', 'Hello {{first_name}} from {{salon}}') RETURNING id`);
      return { n: await sendCampaign(db, c.id), id: c.id };
    });
    expect(sent.n).toBe(before);
    const msg = await system.one<{ body: string; subject: string }>(`SELECT body, subject FROM notifications WHERE campaign_id = $1 AND customer_id = $2`, [sent.id, ids.yes]);
    expect(msg.subject).toBe("Hi Yes");
    expect(msg.body).toMatch(/Unsubscribe: .*\/unsubscribe\//);
    expect(await system.maybe(`SELECT 1 FROM notifications WHERE campaign_id = $1 AND to_address = 'no@example.com'`, [sent.id])).toBeNull();
    await expect(withTenant(S.salonId, null, (db) => sendCampaign(db, sent.id))).rejects.toThrow(/already/);

    const token = unsubscribeToken(ids.yes);
    expect(verifyUnsubscribeToken(token)).toBe(ids.yes);
    expect(verifyUnsubscribeToken(token.slice(0, -2) + "xx")).toBeNull();
    await unsubscribe(ids.yes);
    expect(await withTenant(S.salonId, null, (db) => audienceCount(db, "email", "all"))).toBe(before - 1);
  });

  it("we-miss-you emails go to lapsed clients once", async () => {
    const cid = await withTenant(S.salonId, null, async (db) => {
      const c = await db.one<{ id: string }>(`INSERT INTO customers (salon_id, first_name, email, accepts_email_marketing) VALUES (app_salon_id(), 'Lapsed', 'lapsed@example.com', true) RETURNING id`);
      const items = await planManualItems(db, [{ serviceId: S.svc("Cut & finish"), staffId: S.staffId }], at(nextWeekday(20), "09:30"));
      const a = await createAppointment(db, { customerId: c.id, items, source: "salon", actor, notify: false });
      await db.query(`UPDATE appointments SET status = 'completed', starts_at = now() - interval '20 weeks', ends_at = now() - interval '20 weeks' + interval '45 minutes' WHERE id = $1`, [a.id]);
      return c.id;
    });
    await system.query(`UPDATE salons SET winback_enabled = true, winback_weeks = 8, timezone = 'Pacific/Kiritimati' WHERE id = $1`, [S.salonId]);
    // pick a timezone where it's daytime now, so the run isn't skipped
    const { DateTime } = await import("luxon");
    const zone = ["Europe/London", "America/New_York", "Asia/Tokyo", "Australia/Sydney", "America/Los_Angeles", "Asia/Kolkata"].find((z) => { const h = DateTime.now().setZone(z).hour; return h >= 9 && h < 19; })!;
    await system.query(`UPDATE salons SET timezone = $2 WHERE id = $1`, [S.salonId, zone]);
    await runMarketingAutomations();
    await runMarketingAutomations();
    const n = await system.query(`SELECT 1 FROM notifications WHERE customer_id = $1 AND key = 'winback'`, [cid]);
    expect(n.length).toBe(1);
  });
});
