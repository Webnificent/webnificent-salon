"use server";

import { revalidatePath } from "next/cache";
import { DateTime } from "luxon";
import { type ActionState, safe, str } from "@/core/action";
import { UserError } from "@/core/errors";
import { salonAction } from "@/salon/context";
import { appUrl, render, DEFAULT_TEMPLATES } from "@/salon/notifications";

export async function addWaitlistAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_all", "waitlist");
    const customerId = str(f, "customerId");
    if (!customerId) throw new UserError("Choose a client.");
    const earliest = str(f, "earliest"), latest = str(f, "latest") || earliest;
    if (!earliest || latest < earliest) throw new UserError("Choose a valid date range.");
    await ctx.db((db) => db.query(
      `INSERT INTO waitlist (salon_id, customer_id, service_id, staff_id, earliest, latest, notes) VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6)`,
      [customerId, str(f, "serviceId") || null, str(f, "staffId") || null, earliest, latest, str(f, "notes") || null]));
    revalidatePath("/app/waitlist");
    return { ok: "Added to the waitlist." };
  });
}

export async function updateWaitlistAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("diary.manage_all", "waitlist");
    const id = str(f, "id");
    const op = str(f, "op");
    await ctx.db(async (db) => {
      if (op === "notify") {
        const w = await db.one<{ customer_id: string; email: string | null; first_name: string; earliest: string }>(
          `SELECT w.customer_id, c.email, c.first_name, w.earliest FROM waitlist w JOIN customers c ON c.id = w.customer_id WHERE w.id = $1`, [id]);
        if (!w.email) throw new UserError("This client has no email address.");
        const vars = { salon: ctx.salon.name, first_name: w.first_name, date: DateTime.fromISO(w.earliest).toFormat("ccc d LLL"), booking_url: `${appUrl()}/${ctx.salon.slug}` };
        const t = DEFAULT_TEMPLATES.waitlist_offer.email;
        await db.query(`INSERT INTO notifications (salon_id, customer_id, key, channel, to_address, subject, body) VALUES (app_salon_id(), $1, 'waitlist_offer', 'email', $2, $3, $4)`,
          [w.customer_id, w.email, render(t.subject!, vars), render(t.body, vars)]);
        await db.query(`UPDATE waitlist SET status = 'offered', notified_at = now() WHERE id = $1`, [id]);
      } else if (["booked", "removed"].includes(op)) {
        await db.query(`UPDATE waitlist SET status = $2 WHERE id = $1`, [id, op]);
      }
    });
    revalidatePath("/app/waitlist");
    return { ok: op === "notify" ? "Client notified." : "Updated." };
  });
}
