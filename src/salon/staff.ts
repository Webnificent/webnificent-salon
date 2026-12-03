import { z } from "zod";
import type { Db } from "@/core/db";
import { UserError } from "@/core/errors";

export const staffSchema = z.object({
  display_name: z.string().trim().min(1, "Enter a name").max(80),
  email: z.string().trim().toLowerCase().email().or(z.literal("")).transform((v) => v || null),
  phone: z.string().trim().max(30).transform((v) => v || null),
  title: z.string().trim().max(80).transform((v) => v || null),
  bio: z.string().trim().max(1000).transform((v) => v || null),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  employment: z.enum(["employed", "self_employed", "chair_rental"]),
  bookable: z.boolean(),
});

export async function assertStaffLimit(db: Db, maxStaff: number | null) {
  if (maxStaff == null) return;
  const n = (await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM staff WHERE active`)).n;
  if (n >= maxStaff) {
    throw new UserError(`Your plan includes up to ${maxStaff} team member${maxStaff === 1 ? "" : "s"}. Upgrade your plan to add more.`, "plan_limit");
  }
}

export async function createStaff(db: Db, input: z.infer<typeof staffSchema>, maxStaff: number | null) {
  await assertStaffLimit(db, maxStaff);
  return db.one<{ id: string }>(
    `INSERT INTO staff (salon_id, location_id, display_name, email, phone, title, bio, color, employment, bookable)
     VALUES (app_salon_id(), (SELECT id FROM locations WHERE active ORDER BY created_at LIMIT 1), $1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [input.display_name, input.email, input.phone, input.title, input.bio, input.color, input.employment, input.bookable],
  );
}

export type WeekHours = { weekday: number; starts: string; ends: string }[];

export async function setStaffHours(db: Db, staffId: string, hours: WeekHours) {
  for (const h of hours) {
    if (!/^\d{2}:\d{2}$/.test(h.starts) || !/^\d{2}:\d{2}$/.test(h.ends) || h.ends <= h.starts) throw new UserError("Each shift must end after it starts.");
  }
  await db.query(`DELETE FROM staff_hours WHERE staff_id = $1`, [staffId]);
  for (const h of hours) {
    await db.query(`INSERT INTO staff_hours (salon_id, staff_id, weekday, starts, ends) VALUES (app_salon_id(), $1, $2, $3, $4)`, [staffId, h.weekday, h.starts, h.ends]);
  }
}

export async function setStaffServices(db: Db, staffId: string, serviceIds: string[]) {
  await db.query(`DELETE FROM staff_services WHERE staff_id = $1 AND NOT (service_id = ANY($2::uuid[]))`, [staffId, serviceIds]);
  for (const id of serviceIds) {
    await db.query(`INSERT INTO staff_services (salon_id, staff_id, service_id) VALUES (app_salon_id(), $1, $2) ON CONFLICT DO NOTHING`, [staffId, id]);
  }
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
