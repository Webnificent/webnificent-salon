import { DateTime } from "luxon";
import { closePools, system, withTenant } from "../src/core/db";
import { hashPassword } from "../src/core/auth/password";
import { createSalonWithOwner } from "../src/salon/signup";
import { createAppointment, planManualItems, setAppointmentStatus } from "../src/salon/appointments";
import { recordPayment } from "../src/salon/payments";
import { completeTestConnect } from "../src/salon/connect";
import { publicName } from "../src/salon/reviews";
import { saveProduct } from "../src/salon/stock";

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
  // salon directory: list the demo in Leeds
  await system.query(
    `UPDATE salons SET listed = true, city = 'Leeds',
            listing_about = COALESCE(listing_about, 'Award-winning colour team in central Leeds. Balayage, lived-in blondes and precision cuts. Step-free access, 2 minutes from the station.')
      WHERE id = $1 AND city IS NULL`, [demo.id]);
  // stock control: switch it on for the demo and add a shelf of products
  await system.query(`INSERT INTO salon_feature_overrides (salon_id, feature, enabled) VALUES ($1, 'stock', true) ON CONFLICT DO NOTHING`, [demo.id]);
  if (!(await system.maybe(`SELECT 1 FROM products WHERE salon_id = $1`, [demo.id]))) {
    const owner = await system.one<{ user_id: string }>(`SELECT user_id FROM memberships WHERE salon_id = $1 AND role = 'owner' LIMIT 1`, [demo.id]);
    await withTenant(demo.id, owner.user_id, async (db) => {
      const shelf: [string, string, "retail" | "professional", number, number, number, number][] = [
        ["Repair shampoo 250ml", "Olaplex", "retail", 1400, 2800, 9, 3],
        ["Bond conditioner 250ml", "Olaplex", "retail", 1400, 2800, 2, 3],
        ["Heat protect spray 200ml", "Kérastase", "retail", 1100, 2400, 6, 2],
        ["Curl cream 150ml", "Bumble and bumble", "retail", 1000, 2200, 4, 2],
        ["Purple toning shampoo 300ml", "Fudge", "retail", 600, 1500, 1, 2],
        ["Permanent colour 60ml 7.1", "Wella Koleston", "professional", 650, 0, 14, 6],
        ["Developer 6% 1L", "Wella Welloxon", "professional", 900, 0, 3, 2],
        ["Foils 100m roll", "Procare", "professional", 1200, 0, 5, 2],
      ];
      for (const [name, brand, kind, cost, price, qty, reorder] of shelf) {
        await saveProduct(db, null, { name, brand, barcode: "", kind, cost_pence: cost, price_pence: price, reorder_level: reorder }, { qty, userId: owner.user_id });
      }
    });
  }
  // marketing: a welcome offer and the "we miss you" email switched on
  if (!(await system.maybe(`SELECT 1 FROM offers WHERE salon_id = $1`, [demo.id]))) {
    await system.query(
      `INSERT INTO offers (salon_id, code, description, kind, value, new_clients_only) VALUES ($1, 'WELCOME10', 'First visit offer', 'percent', 10, true)`, [demo.id]);
    await system.query(`INSERT INTO offers (salon_id, code, description, kind, value, min_spend_pence) VALUES ($1, 'COMEBACK', 'We miss you', 'fixed', 1000, 4000)`, [demo.id]);
    await system.query(`UPDATE salons SET winback_enabled = true, winback_offer_id = (SELECT id FROM offers WHERE salon_id = $1 AND code = 'COMEBACK') WHERE id = $1`, [demo.id]);
  }
  // verified reviews on some completed visits
  if (!(await system.maybe(`SELECT 1 FROM reviews WHERE salon_id = $1`, [demo.id]))) {
    const done = await system.query<{ id: string; customer_id: string; first_name: string; last_name: string | null; staff_id: string; ends_at: Date }>(
      `SELECT a.id, a.customer_id, c.first_name, c.last_name, a.ends_at,
              (SELECT staff_id FROM appointment_items i WHERE i.appointment_id = a.id ORDER BY sort LIMIT 1) AS staff_id
         FROM appointments a JOIN customers c ON c.id = a.customer_id
        WHERE a.salon_id = $1 AND a.status = 'completed' ORDER BY a.ends_at DESC LIMIT 9`, [demo.id]);
    const words: [number, string | null, string | null][] = [
      [5, "Best colour I've ever had. Priya listened to exactly what I wanted and the toner is perfect.", "Thank you so much! See you in 8 weeks."],
      [5, "Lovely relaxed salon, really easy to book online and they sent a reminder the day before.", null],
      [4, "Great cut, running about 10 minutes late but worth the wait.", "Sorry about the wait, and thanks for your patience!"],
      [5, null, null],
      [5, "Friendly team, fair prices and my hair has never felt healthier.", null],
      [5, "Booked at 10pm for the next morning, so handy.", null],
      [4, "Really happy with my balayage.", null],
      [5, null, null],
      [5, "Five stars, would recommend to anyone in Leeds.", null],
    ];
    for (const [i, a] of done.entries()) {
      const [rating, comment, reply] = words[i % words.length];
      await system.query(
        `INSERT INTO reviews (salon_id, appointment_id, customer_id, staff_id, rating, comment, author_name, reply, replied_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8::text IS NULL THEN NULL ELSE $9::timestamptz + interval '1 day' END, $9::timestamptz + interval '3 hours')
         ON CONFLICT (appointment_id) DO NOTHING`,
        [demo.id, a.id, a.customer_id, a.staff_id, rating, comment, publicName(a.first_name, a.last_name), reply, a.ends_at]);
    }
  }
}

main().then(() => closePools()).catch(async (e) => { console.error(e); await closePools(); process.exit(1); });
