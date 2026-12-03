import { z } from "zod";
import { systemTx } from "@/core/db";
import { UserError } from "@/core/errors";
import { hashPassword } from "@/core/auth/password";
import { RESERVED_SLUGS } from "@/core/tenancy/resolve";
import { audit } from "@/core/audit";

export const TRIAL_DAYS = 14;
export const TRIAL_SMS_CREDITS = 50;

export const signupSchema = z.object({
  salonName: z.string().trim().min(2, "Enter your salon's name").max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, "Use 3–48 lowercase letters, numbers or dashes"),
  ownerName: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(10, "Password must be at least 10 characters"),
  phone: z.string().trim().max(30).optional().default(""),
  planCode: z.enum(["solo", "starter", "business", "professional", "enterprise"]).default("starter"),
  starterServices: z.boolean().default(true),
});

export function slugify(name: string) {
  return name.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

const STARTER = [
  { cat: "Cutting & styling", items: [
    { name: "Cut & finish", active: 45, proc: 0, fin: 0, price: 4500 },
    { name: "Blow dry", active: 30, proc: 0, fin: 0, price: 2800 },
    { name: "Gents cut", active: 30, proc: 0, fin: 0, price: 2200 },
  ] },
  { cat: "Colour", items: [
    { name: "Full head colour", active: 30, proc: 35, fin: 30, price: 7500, patch: true, deposit: 2000 },
    { name: "Root tint", active: 25, proc: 30, fin: 20, price: 5500, patch: true },
  ] },
];

export async function createSalonWithOwner(raw: unknown, opts: { existingUserId?: string; ip?: string | null } = {}) {
  const input = signupSchema.parse(raw);
  if (RESERVED_SLUGS.has(input.slug)) throw new UserError("That booking address is reserved. Please choose another.");
  const pwHash = opts.existingUserId ? null : await hashPassword(input.password);
  return systemTx(async (db) => {
    if (await db.maybe(`SELECT 1 FROM salons WHERE slug = $1`, [input.slug])) {
      throw new UserError("That booking address is already taken.", "slug_taken");
    }
    let userId = opts.existingUserId;
    if (!userId) {
      if (await db.maybe(`SELECT 1 FROM users WHERE email = $1`, [input.email])) {
        throw new UserError("An account with this email already exists. Sign in to add a salon.", "email_taken");
      }
      userId = (await db.one<{ id: string }>(
        `INSERT INTO users (email, name, phone, password_hash) VALUES ($1,$2,$3,$4) RETURNING id`,
        [input.email, input.ownerName, input.phone || null, pwHash],
      )).id;
    }
    const salon = await db.one<{ id: string }>(
      `INSERT INTO salons (name, slug, email, phone, plan_code, subscription_status, trial_ends_at, sms_credits, cancellation_policy)
       VALUES ($1,$2,$3,$4,$5,'trialing', now() + ($6 || ' days')::interval, $7,
         'Please give at least 24 hours notice if you need to cancel or move your appointment.') RETURNING id`,
      [input.salonName, input.slug, input.email, input.phone || null, input.planCode, String(TRIAL_DAYS), TRIAL_SMS_CREDITS],
    );
    const loc = await db.one<{ id: string }>(`INSERT INTO locations (salon_id, name) VALUES ($1, $2) RETURNING id`, [salon.id, input.salonName]);
    for (let d = 1; d <= 6; d++) {
      await db.query(`INSERT INTO opening_hours (salon_id, location_id, weekday, opens, closes) VALUES ($1,$2,$3,'09:00','17:30')`, [salon.id, loc.id, d]);
    }
    const staff = await db.one<{ id: string }>(
      `INSERT INTO staff (salon_id, location_id, user_id, display_name, email, title) VALUES ($1,$2,$3,$4,$5,'Owner') RETURNING id`,
      [salon.id, loc.id, userId, input.ownerName, input.email],
    );
    for (let d = 2; d <= 6; d++) {
      await db.query(`INSERT INTO staff_hours (salon_id, staff_id, weekday, starts, ends) VALUES ($1,$2,$3,'09:00','17:30')`, [salon.id, staff.id, d]);
    }
    await db.query(`INSERT INTO memberships (salon_id, user_id, role, staff_id) VALUES ($1,$2,'owner',$3)`, [salon.id, userId, staff.id]);
    if (input.starterServices) {
      let csort = 0;
      for (const c of STARTER) {
        const cat = await db.one<{ id: string }>(`INSERT INTO service_categories (salon_id, name, sort) VALUES ($1,$2,$3) RETURNING id`, [salon.id, c.cat, csort++]);
        let ssort = 0;
        for (const s of c.items) {
          const svc = await db.one<{ id: string }>(
            `INSERT INTO services (salon_id, category_id, name, active_min, processing_min, finish_min, price_pence, patch_test_required, deposit_type, deposit_value, sort)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
            [salon.id, cat.id, s.name, s.active, s.proc, s.fin, s.price, "patch" in s && !!s.patch, "deposit" in s ? "fixed" : "none", ("deposit" in s && s.deposit) || 0, ssort++],
          );
          await db.query(`INSERT INTO staff_services (salon_id, staff_id, service_id) VALUES ($1,$2,$3)`, [salon.id, staff.id, svc.id]);
        }
      }
    }
    await audit(db, { salonId: salon.id, actorUserId: userId, action: "salon.created", data: { plan: input.planCode }, ip: opts.ip });
    return { salonId: salon.id, userId };
  });
}
