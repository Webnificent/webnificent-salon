import { DateTime } from "luxon";
import { closePools, system, withTenant } from "../src/core/db";
import { hashPassword } from "../src/core/auth/password";
import { createSalonWithOwner } from "../src/salon/signup";
import { createAppointment, planManualItems, setAppointmentStatus } from "../src/salon/appointments";
import { recordPayment } from "../src/salon/payments";
import { completeTestConnect } from "../src/salon/connect";

/** Creates a super admin and a demo salon with team, services, clients and a week of bookings. */
async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@webnificent.test";
  const adminPw = process.env.SEED_ADMIN_PASSWORD ?? "Webnificent-admin-1";
  await system.query(
    `INSERT INTO users (email, name, password_hash, is_super_admin, email_verified_at) VALUES ($1, 'Platform Admin', $2, true, now())
     ON CONFLICT (email) DO UPDATE SET is_super_admin = true`, [adminEmail, await hashPassword(adminPw)]);

  if (await system.maybe(`SELECT 1 FROM salons WHERE slug = 'demo-studio'`)) {
    console.log("demo salon already exists");
    await demoUpkeep();
    return;
  }
  const { salonId, userId } = await createSalonWithOwner({
    salonName: "Demo Hair Studio", slug: "demo-studio", ownerName: "Sam Owner", email: "owner@demo.test", password: "Demo-salon-pass-1",
    phone: "07700 900000", planCode: "business", starterServices: true,
  });
  await system.query(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [userId]);
  await system.query(`UPDATE salons SET address = '12 High Street, Leeds LS1 1AA', tagline = 'Colour, cuts and care in the heart of Leeds', brand_color = '#0e6b6b', sms_reminders = true WHERE id = $1`, [salonId]);

  await withTenant(salonId, userId, async (db) => {
    const loc = await db.one<{ id: string }>(`SELECT id FROM locations LIMIT 1`);
    const team = [
      { name: "Priya", title: "Colour specialist", color: "#d9488f" },
      { name: "Jordan", title: "Senior stylist", color: "#2f80ed" },
    ];
    for (const t of team) {
      const s = await db.one<{ id: string }>(`INSERT INTO staff (salon_id, location_id, display_name, title, color) VALUES (app_salon_id(), $1, $2, $3, $4) RETURNING id`, [loc.id, t.name, t.title, t.color]);
      await db.query(`INSERT INTO staff_hours (salon_id, staff_id, weekday, starts, ends) SELECT app_salon_id(), $1, d, '09:00', '18:00' FROM generate_series(1,6) d WHERE d <> 3`, [s.id]);
      await db.query(`INSERT INTO staff_services (salon_id, staff_id, service_id) SELECT app_salon_id(), $1, id FROM services`, [s.id]);
    }
    const names = [["Amelia", "Brown"], ["Olivia", "Patel"], ["Isla", "Wilson"], ["Mia", "Taylor"], ["Ava", "Davies"], ["Noah", "Evans"], ["Leo", "Thomas"], ["Grace", "Roberts"], ["Ruby", "Walker"], ["Ella", "Wright"]];
    const custIds: string[] = [];
    for (const [f, l] of names) {
      custIds.push((await db.one<{ id: string }>(
        `INSERT INTO customers (salon_id, first_name, last_name, email, phone, accepts_email_marketing, tags) VALUES (app_salon_id(), $1, $2, $3, $4, true, $5) RETURNING id`,
        [f, l, `${f.toLowerCase()}.${l.toLowerCase()}@example.com`, `07700 9${String(custIds.length).padStart(5, "0")}`, custIds.length % 3 === 0 ? ["vip"] : []])).id);
    }
    await db.query(`UPDATE customers SET allergies = 'PPD sensitivity – patch test every visit' WHERE id = $1`, [custIds[1]]);
    const staff = await db.query<{ id: string }>(`SELECT id FROM staff ORDER BY created_at`);
    const services = await db.query<{ id: string; name: string }>(`SELECT id, name FROM services`);
    const svc = (n: string) => services.find((s) => s.name === n)!.id;
    const tz = "Europe/London";
    const actor = { userId, label: "Sam Owner" };
    let k = 0;
    for (let d = -6; d <= 6; d++) {
      const day = DateTime.now().setZone(tz).startOf("day").plus({ days: d });
      if (day.weekday === 7) continue;
      const plan: [string, number, string][] = [["Cut & finish", 0, "09:30"], ["Full head colour", 1, "10:00"], ["Blow dry", 2, "11:00"], ["Gents cut", 0, "14:00"], ["Root tint", 1, "15:00"]];
      for (const [name, si, time] of plan) {
        const st = staff[si];
        if ((day.weekday === 3 && si > 0) || (si === 0 && day.weekday === 1)) continue;
        const [h, m] = time.split(":").map(Number);
        try {
          await db.query("SAVEPOINT seed");
          const items = await planManualItems(db, [{ serviceId: svc(name), staffId: st.id }], day.set({ hour: h, minute: m }).toMillis());
          const a = await createAppointment(db, { customerId: custIds[k++ % custIds.length], items, source: k % 3 === 0 ? "online" : "salon", actor, notify: false });
          if (d < 0) {
            if (k % 11 === 0) await setAppointmentStatus(db, a.id, "no_show", { actor });
            else {
              const total = items.reduce((s, i) => s + i.price_pence, 0);
              await recordPayment(db, { appointmentId: a.id, method: k % 2 ? "card_terminal" : "cash", amountPence: total, userId, actorLabel: "Sam Owner" });
              await setAppointmentStatus(db, a.id, "completed", { actor });
            }
          }
          await db.query("RELEASE SAVEPOINT seed");
        } catch (e) {
          await db.query("ROLLBACK TO SAVEPOINT seed");
          console.warn("skip", name, (e as Error).message);
        }
      }
    }
    // backdate payments to their appointment days so reports look realistic
    await db.query(`UPDATE payments p SET created_at = a.ends_at FROM appointments a WHERE a.id = p.appointment_id`);
  });
  await demoUpkeep();
  console.log(`Seeded.\n  Super admin: ${adminEmail} / ${adminPw}\n  Demo salon owner: owner@demo.test / Demo-salon-pass-1\n  Booking page: /demo-studio`);
}

/**
 * Brings an existing demo salon up to date with newer features, so the live demo shows them
 * without being re-created. Every step must be safe to run on each deploy.
 */
async function demoUpkeep() {
  const demo = await system.maybe<{ id: string; stripe_account_id: string | null }>(`SELECT id, stripe_account_id FROM salons WHERE slug = 'demo-studio'`);
  if (!demo) return;
  // card payments: show the demo as connected (test mode only, never with live Stripe keys)
  if (!process.env.STRIPE_SECRET_KEY && !demo.stripe_account_id) await completeTestConnect(demo.id);
}

main().then(() => closePools()).catch(async (e) => { console.error(e); await closePools(); process.exit(1); });
