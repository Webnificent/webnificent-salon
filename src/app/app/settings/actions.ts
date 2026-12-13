"use server";

import { revalidatePath } from "next/cache";
import { resolveTxt } from "node:dns/promises";
import { z } from "zod";
import { type ActionState, bool, int, safe, str } from "@/core/action";
import { isUniqueViolation } from "@/core/db";
import { UserError } from "@/core/errors";
import { audit } from "@/core/audit";
import { salonAction } from "@/salon/context";
import { canTakeCards, completeTestConnect, resetTestConnect } from "@/salon/connect";
import { system } from "@/core/db";
import { redirect } from "next/navigation";
import { DEFAULT_TEMPLATES, type TemplateKey } from "@/salon/notifications";

const tzs = new Set(Intl.supportedValuesOf("timeZone"));

export async function saveDetailsAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    const v = z.object({
      name: z.string().trim().min(2).max(80),
      email: z.string().trim().email().or(z.literal("")).transform((x) => x || null),
      phone: z.string().trim().max(30).transform((x) => x || null),
      address: z.string().trim().max(300).transform((x) => x || null),
      timezone: z.string().refine((t) => tzs.has(t), "Choose a valid time zone"),
      vat_number: z.string().trim().max(30).transform((x) => x || null),
    }).parse({ name: str(f, "name"), email: str(f, "email"), phone: str(f, "phone"), address: str(f, "address"), timezone: str(f, "timezone"), vat_number: str(f, "vat_number") });
    await ctx.db(async (db) => {
      await db.query(`UPDATE salons SET name=$1, email=$2, phone=$3, address=$4, timezone=$5, vat_number=$6 WHERE id = app_salon_id()`,
        [v.name, v.email, v.phone, v.address, v.timezone, v.vat_number]);
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "settings.details" });
    });
    revalidatePath("/app", "layout");
    return { ok: "Salon details saved." };
  });
}

export async function saveOpeningHoursAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    await ctx.db(async (db) => {
      const loc = await db.one<{ id: string }>(`SELECT id FROM locations WHERE active ORDER BY created_at LIMIT 1`);
      await db.query(`DELETE FROM opening_hours WHERE location_id = $1`, [loc.id]);
      for (let d = 1; d <= 7; d++) {
        if (!bool(f, `open_${d}`)) continue;
        const o = str(f, `opens_${d}`), c = str(f, `closes_${d}`);
        if (!o || !c || c <= o) throw new UserError("Closing time must be after opening time.");
        await db.query(`INSERT INTO opening_hours (salon_id, location_id, weekday, opens, closes) VALUES (app_salon_id(), $1, $2, $3, $4)`, [loc.id, d, o, c]);
      }
    });
    revalidatePath("/app/settings");
    return { ok: "Opening hours saved." };
  });
}

export async function saveBookingRulesAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    const v = {
      booking_enabled: bool(f, "booking_enabled"),
      slot_interval_min: [5, 10, 15, 20, 30, 60].includes(int(f, "slot_interval_min")) ? int(f, "slot_interval_min") : 15,
      booking_lead_min: Math.max(0, Math.min(int(f, "booking_lead_hours") * 60, 7 * 24 * 60)),
      booking_window_days: Math.max(1, Math.min(int(f, "booking_window_days"), 365)),
      cancel_notice_hours: Math.max(0, Math.min(int(f, "cancel_notice_hours"), 168)),
      cancellation_policy: str(f, "cancellation_policy").slice(0, 2000) || null,
      allow_guest_booking: bool(f, "allow_guest_booking"),
      new_client_deposit_percent: Math.max(0, Math.min(int(f, "new_client_deposit_percent"), 100)),
      no_show_fee_percent: Math.max(0, Math.min(int(f, "no_show_fee_percent"), 100)),
    };
    await ctx.db((db) => db.query(
      `UPDATE salons SET booking_enabled=$1, slot_interval_min=$2, booking_lead_min=$3, booking_window_days=$4, cancel_notice_hours=$5,
         cancellation_policy=$6, allow_guest_booking=$7, new_client_deposit_percent=$8, no_show_fee_percent=$9 WHERE id = app_salon_id()`,
      Object.values(v)));
    revalidatePath("/app/settings");
    return { ok: "Booking rules saved." };
  });
}

export async function saveNotificationSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    await ctx.db((db) => db.query(`UPDATE salons SET email_reminders=$1, sms_reminders=$2, reminder_hours=$3 WHERE id = app_salon_id()`,
      [bool(f, "email_reminders"), bool(f, "sms_reminders"), Math.max(1, Math.min(int(f, "reminder_hours", 24), 168))]));
    revalidatePath("/app/messages");
    return { ok: "Saved." };
  });
}

export async function savePaymentsAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "payments");
    const on = bool(f, "payments_enabled");
    if (on && !canTakeCards(ctx.salon)) throw new UserError("Finish setting up card payments with Stripe first.");
    await ctx.db((db) => db.query(`UPDATE salons SET payments_enabled=$1 WHERE id = app_salon_id()`, [on]));
    revalidatePath("/app/settings");
    return { ok: "Saved." };
  });
}

/** Test mode: the pretend Stripe sign-up page's "Finish setup" button. */
export async function finishTestConnectAction(_: ActionState): Promise<ActionState> {
  const r = await safe(async () => {
    const ctx = await salonAction("billing.manage", "payments");
    await completeTestConnect(ctx.salon.id);
    await audit(system, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "payments.connect_test" });
  });
  if (r?.error) return r;
  revalidatePath("/app", "layout");
  redirect("/app/settings?payments=back#payments");
}

/** Test mode: undo the pretend sign-up so it can be tried again. */
export async function resetTestConnectAction(_: ActionState): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("billing.manage", "payments");
    await resetTestConnect(ctx.salon.id);
    revalidatePath("/app/settings");
    return { ok: "Test card payment setup removed." };
  });
}

export async function saveBrandingAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    const color = str(f, "brand_color");
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new UserError("Choose a colour.");
    const logo = str(f, "logo_url");
    if (logo && !/^https:\/\/[^\s"'<>]+$/.test(logo)) throw new UserError("Logo must be an https:// image link.");
    await ctx.db((db) => db.query(`UPDATE salons SET brand_color=$1, logo_url=$2, tagline=$3 WHERE id = app_salon_id()`, [color, logo || null, str(f, "tagline").slice(0, 160) || null]));
    revalidatePath("/app/booking-site");
    return { ok: "Branding saved." };
  });
}

export async function addDomainAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "custom_domain");
    const host = str(f, "hostname").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) throw new UserError("Enter a domain like book.yoursalon.co.uk");
    try {
      await ctx.db((db) => db.query(`INSERT INTO salon_domains (salon_id, hostname) VALUES (app_salon_id(), $1)`, [host]));
    } catch (e) {
      if (isUniqueViolation(e)) throw new UserError("That domain is already connected to a salon.");
      throw e;
    }
    revalidatePath("/app/booking-site");
    return { ok: "Domain added. Follow the DNS steps to verify it." };
  });
}

export async function verifyDomainAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage", "custom_domain");
    const id = str(f, "id");
    const d = await ctx.db((db) => db.one<{ hostname: string; verify_token: string }>(`SELECT hostname, verify_token FROM salon_domains WHERE id = $1`, [id]));
    let records: string[][] = [];
    try { records = await resolveTxt(`_webnificent.${d.hostname}`); } catch { /* not found */ }
    if (!records.flat().includes(`webnificent-verify=${d.verify_token}`)) throw new UserError("We couldn't find the TXT record yet. DNS changes can take up to an hour.");
    await ctx.db((db) => db.query(`UPDATE salon_domains SET verified_at = now() WHERE id = $1`, [id]));
    revalidatePath("/app/booking-site");
    return { ok: "Domain verified." };
  });
}

export async function removeDomainAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    await ctx.db((db) => db.query(`DELETE FROM salon_domains WHERE id = $1`, [str(f, "id")]));
    revalidatePath("/app/booking-site");
    return { ok: "Domain removed." };
  });
}

export async function saveTemplateAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    const key = str(f, "key") as TemplateKey;
    const channel = str(f, "channel");
    if (!(key in DEFAULT_TEMPLATES) || !["email", "sms"].includes(channel)) throw new UserError("Unknown template.");
    if (bool(f, "reset")) {
      await ctx.db((db) => db.query(`DELETE FROM notification_templates WHERE key = $1 AND channel = $2`, [key, channel]));
      revalidatePath("/app/messages");
      return { ok: "Reset to the default wording." };
    }
    const body = str(f, "body");
    if (!body) throw new UserError("The message can't be empty.");
    if (channel === "sms" && body.length > 480) throw new UserError("Keep texts under 480 characters (3 SMS).");
    await ctx.db((db) => db.query(
      `INSERT INTO notification_templates (salon_id, key, channel, subject, body, enabled) VALUES (app_salon_id(), $1, $2, $3, $4, $5)
       ON CONFLICT (salon_id, key, channel) DO UPDATE SET subject = EXCLUDED.subject, body = EXCLUDED.body, enabled = EXCLUDED.enabled`,
      [key, channel, str(f, "subject") || null, body, bool(f, "enabled")]));
    revalidatePath("/app/messages");
    return { ok: "Template saved." };
  });
}

export async function saveListingAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    const listed = bool(f, "listed");
    const city = str(f, "city").replace(/\s+/g, " ").slice(0, 60);
    const about = str(f, "listing_about").slice(0, 600);
    if (listed && city.length < 2) throw new UserError("Add your town or city so clients nearby can find you.");
    await ctx.db((db) => db.query(`UPDATE salons SET listed = $1, city = $2, listing_about = $3 WHERE id = app_salon_id()`, [listed, city || null, about || null]));
    revalidatePath("/app/booking-site");
    return { ok: listed ? "You're listed in the Webnificent salon directory." : "Directory listing saved." };
  });
}
