"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, bool, int, pence, safe, str } from "@/core/action";
import { isUniqueViolation } from "@/core/db";
import { UserError } from "@/core/errors";
import { salonAction } from "@/salon/context";
import { sendCampaign, type Audience } from "@/salon/marketing";

const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function saveOfferAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "marketing");
    const code = str(f, "code").toUpperCase();
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw new UserError("Codes are 3 to 24 letters or numbers, e.g. SPRING20.");
    const kind = str(f, "kind") === "fixed" ? "fixed" : "percent";
    const value = kind === "percent" ? int(f, "percent") : pence(f, "amount");
    if (kind === "percent" && (value < 1 || value > 100)) throw new UserError("Enter a percentage from 1 to 100.");
    if (kind === "fixed" && value <= 0) throw new UserError("Enter an amount off.");
    const maxUses = int(f, "max_uses");
    try {
      await ctx.db((db) => db.query(
        `INSERT INTO offers (salon_id, code, description, kind, value, min_spend_pence, starts_on, ends_on, max_uses, new_clients_only)
         VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [code, str(f, "description").slice(0, 200) || null, kind, value, pence(f, "min_spend"), date(str(f, "starts_on")), date(str(f, "ends_on")), maxUses > 0 ? maxUses : null, bool(f, "new_clients_only")]));
    } catch (e) {
      if (isUniqueViolation(e)) throw new UserError("You already have an offer with that code.");
      throw e;
    }
    revalidatePath("/app/marketing");
    return { ok: `Offer ${code} created.` };
  });
}

export async function toggleOfferAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "marketing");
    await ctx.db((db) => db.query(`UPDATE offers SET active = $2 WHERE id = $1`, [str(f, "id"), str(f, "active") === "true"]));
    revalidatePath("/app/marketing");
    return { ok: "Offer updated." };
  });
}

export async function sendCampaignAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "marketing");
    const channel = str(f, "channel") === "sms" ? "sms" : "email";
    const audience = (["all", "lapsed", "recent", "never_booked_online"].includes(str(f, "audience")) ? str(f, "audience") : "all") as Audience;
    const body = str(f, "body");
    if (!str(f, "name")) throw new UserError("Give the campaign a name.");
    if (!body) throw new UserError("Write your message.");
    if (channel === "email" && !str(f, "subject")) throw new UserError("Add an email subject.");
    if (channel === "sms" && body.length > 300) throw new UserError("Keep text messages under 300 characters.");
    const n = await ctx.db(async (db) => {
      const c = await db.one<{ id: string }>(
        `INSERT INTO campaigns (salon_id, name, channel, audience, lapsed_weeks, subject, body, offer_id, created_by)
         VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [str(f, "name").slice(0, 120), channel, audience, Math.min(52, Math.max(3, int(f, "lapsed_weeks", 8))), channel === "email" ? str(f, "subject").slice(0, 150) : null,
          body.slice(0, 3000), str(f, "offer_id") || null, ctx.user.userId]);
      return sendCampaign(db, c.id);
    });
    revalidatePath("/app/marketing");
    return { ok: `Sent to ${n} client${n === 1 ? "" : "s"}.` };
  });
}

export async function saveAutomationsAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "marketing");
    await ctx.db((db) => db.query(
      `UPDATE salons SET winback_enabled = $1, winback_weeks = $2, winback_offer_id = $3, birthday_enabled = $4, birthday_offer_id = $5 WHERE id = app_salon_id()`,
      [bool(f, "winback_enabled"), Math.min(52, Math.max(3, int(f, "winback_weeks", 8))), str(f, "winback_offer_id") || null, bool(f, "birthday_enabled"), str(f, "birthday_offer_id") || null]));
    revalidatePath("/app/marketing");
    return { ok: "Automatic messages saved." };
  });
}
