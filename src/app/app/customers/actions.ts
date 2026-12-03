"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, bool, safe, str } from "@/core/action";
import { isUniqueViolation } from "@/core/db";
import { UserError } from "@/core/errors";
import { audit } from "@/core/audit";
import { salonAction } from "@/salon/context";
import { anonymiseCustomer } from "@/salon/customers";

const schema = z.object({
  first_name: z.string().trim().min(1, "Enter a first name").max(80),
  last_name: z.string().trim().max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email").or(z.literal("")).transform((v) => v || null),
  phone: z.string().trim().max(30).transform((v) => v || null),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).transform((v) => v || null),
  notes: z.string().trim().max(5000).transform((v) => v || null),
  allergies: z.string().trim().max(2000).transform((v) => v || null),
  tags: z.string().transform((v) => [...new Set(v.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20)),
  preferred_staff_id: z.string().uuid().or(z.literal("")).transform((v) => v || null),
});

function parse(f: FormData) {
  return {
    ...schema.parse({
      first_name: str(f, "first_name"), last_name: str(f, "last_name"), email: str(f, "email"), phone: str(f, "phone"),
      birthday: str(f, "birthday"), notes: str(f, "notes"), allergies: str(f, "allergies"), tags: str(f, "tags"),
      preferred_staff_id: str(f, "preferred_staff_id"),
    }),
    accepts_email_marketing: bool(f, "accepts_email_marketing"),
    accepts_sms_marketing: bool(f, "accepts_sms_marketing"),
    accepts_reminders: bool(f, "accepts_reminders"),
  };
}

export async function createCustomerAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id = "";
  const r = await safe(async () => {
    const ctx = await salonAction("customers.manage", "customers");
    const c = parse(f);
    try {
      id = (await ctx.db((db) => db.one<{ id: string }>(
        `INSERT INTO customers (salon_id, first_name, last_name, email, phone, birthday, notes, allergies, tags, preferred_staff_id,
           accepts_email_marketing, accepts_sms_marketing, accepts_reminders, consent_recorded_at)
         VALUES (app_salon_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now()) RETURNING id`,
        [c.first_name, c.last_name, c.email, c.phone, c.birthday, c.notes, c.allergies, c.tags, c.preferred_staff_id, c.accepts_email_marketing, c.accepts_sms_marketing, c.accepts_reminders]))).id;
    } catch (e) {
      if (isUniqueViolation(e)) throw new UserError("A client with this email already exists.");
      throw e;
    }
  });
  if (r?.error) return r;
  redirect(`/app/customers/${id}`);
}

export async function updateCustomerAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("customers.manage", "customers");
    const id = str(f, "id");
    const c = parse(f);
    try {
      await ctx.db((db) => db.query(
        `UPDATE customers SET first_name=$2, last_name=$3, email=$4, phone=$5, birthday=$6, notes=$7, allergies=$8, tags=$9, preferred_staff_id=$10,
           accepts_email_marketing=$11, accepts_sms_marketing=$12, accepts_reminders=$13, consent_recorded_at = now(), blocked = $14
         WHERE id = $1 AND anonymised_at IS NULL`,
        [id, c.first_name, c.last_name, c.email, c.phone, c.birthday, c.notes, c.allergies, c.tags, c.preferred_staff_id,
          c.accepts_email_marketing, c.accepts_sms_marketing, c.accepts_reminders, bool(f, "blocked")]));
    } catch (e) {
      if (isUniqueViolation(e)) throw new UserError("Another client already uses this email.");
      throw e;
    }
    revalidatePath(`/app/customers/${id}`);
    return { ok: "Client saved." };
  });
}

export async function deleteCustomerAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await safe(async () => {
    const ctx = await salonAction("customers.delete", "customers");
    if (str(f, "confirm").toUpperCase() !== "DELETE") throw new UserError('Type DELETE to confirm.');
    const id = str(f, "id");
    await ctx.db(async (db) => {
      await anonymiseCustomer(db, id);
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "customer.erased", entity: "customer", entityId: id });
    });
  });
  if (r?.error) return r;
  redirect("/app/customers?erased=1");
}
