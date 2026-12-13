import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePools, system, withTenant } from "@/core/db";
import { createAppointment, planManualItems, setAppointmentStatus } from "@/salon/appointments";
import { availableSlots, createOnlineBooking } from "@/salon/booking";
import { searchDirectory } from "@/salon/directory";
import { publicName, publicReviews, submitReview } from "@/salon/reviews";
import { at, makeSalon, nextWeekday, resetDb } from "./helpers";

const actor = { userId: null, label: "test" };
let A: Awaited<ReturnType<typeof makeSalon>>, B: Awaited<ReturnType<typeof makeSalon>>;
beforeAll(async () => {
  await resetDb();
  A = await makeSalon("Alpha Hair");
  B = await makeSalon("Beta Barbers");
});
afterAll(closePools);

/** A finished visit for a new client, as if it happened yesterday. */
async function pastVisit(S: typeof A, email: string, time = "11:00") {
  return withTenant(S.salonId, null, async (db) => {
    const c = await db.one<{ id: string }>(`INSERT INTO customers (salon_id, first_name, last_name, email) VALUES (app_salon_id(), 'Rita', 'Reviewer', $1) RETURNING id`, [email]);
    const day = nextWeekday(4);
    const items = await planManualItems(db, [{ serviceId: S.svc("Cut & finish"), staffId: S.staffId }], at(day, time));
    const a = await createAppointment(db, { customerId: c.id, items, source: "salon", actor, notify: false });
    await db.query(`UPDATE appointments SET status = 'in_progress' WHERE id = $1`, [a.id]);
    await setAppointmentStatus(db, a.id, "completed", { actor });
    await db.query(`UPDATE appointments SET starts_at = now() - interval '1 day', ends_at = now() - interval '1 day' + interval '45 minutes' WHERE id = $1`, [a.id]);
    return a.id;
  });
}

describe("salon directory", () => {
  it("shows only salons that opted in, filtered by town and treatment", async () => {
    expect((await searchDirectory({})).length).toBe(0);
    await system.query(`UPDATE salons SET listed = true, city = 'Leeds' WHERE id = $1`, [A.salonId]);
    await system.query(`UPDATE salons SET listed = true, city = 'York' WHERE id = $1`, [B.salonId]);
    expect((await searchDirectory({})).map((s) => s.name).sort()).toEqual(["Alpha Hair", "Beta Barbers"]);
    const leeds = await searchDirectory({ city: "leeds" });
    expect(leeds.map((s) => s.name)).toEqual(["Alpha Hair"]);
    expect(leeds[0].from_pence).toBeGreaterThan(0);
    expect((await searchDirectory({ q: "colour" })).length).toBe(2); // service names match
    expect((await searchDirectory({ q: "beta" })).map((s) => s.name)).toEqual(["Beta Barbers"]);
    expect((await searchDirectory({ q: "%" })).length).toBe(0); // wildcards are literal
    // salons that stop taking online bookings drop out
    await system.query(`UPDATE salons SET booking_enabled = false WHERE id = $1`, [B.salonId]);
    expect((await searchDirectory({})).map((s) => s.name)).toEqual(["Alpha Hair"]);
    await system.query(`UPDATE salons SET booking_enabled = true WHERE id = $1`, [B.salonId]);
  });

  it("records bookings that came from the directory", async () => {
    const day = nextWeekday(10);
    const slots = await availableSlots(A.salonId, { date: day.toISODate()!, serviceIds: [A.svc("Cut & finish")], staffId: null });
    const r = await createOnlineBooking(A.salonId, {
      serviceIds: [A.svc("Cut & finish")], staffId: null, start: slots[0].start, firstName: "Dee", email: "dee@example.com",
      phone: "07700 900999", acceptPolicy: true, referrer: "directory",
    }, { returnBase: "" });
    const row = await system.one<{ referrer: string }>(`SELECT referrer FROM appointments WHERE ref = $1 AND salon_id = $2`, [r.ref, A.salonId]);
    expect(row.referrer).toBe("directory");
  });
});

describe("verified reviews", () => {
  it("only completed visits can be reviewed, once each", async () => {
    const apptId = await pastVisit(A, "rita@example.com");
    // completing the visit queued a review request
    const q = await withTenant(A.salonId, null, (db) => db.query(`SELECT 1 FROM notifications WHERE appointment_id = $1 AND key = 'review_request'`, [apptId]));
    expect(q.length).toBe(1);

    await expect(submitReview(A.salonId, apptId, { rating: 0, comment: "" })).rejects.toThrow(/1 to 5/);
    await submitReview(A.salonId, apptId, { rating: 5, comment: "Brilliant" });
    await expect(submitReview(A.salonId, apptId, { rating: 4, comment: "again" })).rejects.toThrow(/already/);

    const pub = await publicReviews(A.salonId);
    expect(pub).toMatchObject({ rating: 5, n: 1 });
    expect(pub.latest[0]).toMatchObject({ comment: "Brilliant", author_name: "Rita R." });
    const dir = await searchDirectory({ city: "Leeds" });
    expect(dir[0]).toMatchObject({ rating: 5, review_count: 1 });
  });

  it("a booking that hasn't happened can't be reviewed", async () => {
    const day = nextWeekday(8);
    const id = await withTenant(B.salonId, null, async (db) => {
      const items = await planManualItems(db, [{ serviceId: B.svc("Cut & finish"), staffId: B.staffId }], at(day, "14:00"));
      return (await createAppointment(db, { customerId: null, items, source: "salon", actor, notify: false })).id;
    });
    await expect(submitReview(B.salonId, id, { rating: 5, comment: "" })).rejects.toThrow(/complete/);
  });

  it("hidden reviews leave the page but still count, and stay within their salon", async () => {
    const apptId = await pastVisit(A, "sam@example.com", "15:00");
    const id = await submitReview(A.salonId, apptId, { rating: 1, comment: "rude words" });
    await withTenant(A.salonId, null, (db) => db.query(`UPDATE reviews SET hidden = true WHERE id = $1`, [id]));
    const pub = await publicReviews(A.salonId);
    expect(pub.n).toBe(2);
    expect(pub.rating).toBe(3);
    expect(pub.latest.map((r) => r.id)).not.toContain(id);
    // salon B can't see A's reviews
    const seen = await withTenant(B.salonId, null, (db) => db.query(`SELECT id FROM reviews`));
    expect(seen.length).toBe(0);
  });

  it("public names are first name and initial", () => {
    expect(publicName("Jo", "smith")).toBe("Jo S.");
    expect(publicName(null, null)).toBe("Client");
  });
});
