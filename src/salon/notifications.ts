import type { Db } from "@/core/db";
import { system, systemTx } from "@/core/db";
import { emailProvider, smsProvider, toE164 } from "@/core/notify/providers";
import { resolveFeatures } from "@/core/features";
import { fmtDate, fmtTime, money } from "./time";

export type TemplateKey =
  | "booking_confirmed"
  | "booking_reminder"
  | "booking_rescheduled"
  | "booking_cancelled"
  | "deposit_request"
  | "payment_receipt"
  | "payment_request"
  | "review_request"
  | "waitlist_offer";

type Tpl = { subject?: string; body: string };

export const DEFAULT_TEMPLATES: Record<TemplateKey, { email: Tpl; sms?: Tpl; label: string }> = {
  booking_confirmed: {
    label: "Booking confirmation",
    email: {
      subject: "Your appointment at {{salon}} is confirmed",
      body: "Hi {{first_name}},\n\nYou're booked in at {{salon}}.\n\n{{date}} at {{time}}\n{{services}}\nRef: {{ref}}\n\n{{deposit_line}}Need to change it? Manage your booking here:\n{{manage_url}}\n\n{{policy}}\n\nSee you soon,\n{{salon}}",
    },
    sms: { body: "{{salon}}: you're booked for {{date}} at {{time}} ({{services_short}}). Manage: {{manage_url}}" },
  },
  booking_reminder: {
    label: "Appointment reminder",
    email: {
      subject: "Reminder: {{salon}} on {{date}} at {{time}}",
      body: "Hi {{first_name}},\n\nThis is a reminder of your appointment at {{salon}}.\n\n{{date}} at {{time}}\n{{services}}\n\nIf you can't make it, please let us know:\n{{manage_url}}\n\n{{salon}}",
    },
    sms: { body: "Reminder from {{salon}}: {{date}} at {{time}}. Can't make it? {{manage_url}}" },
  },
  booking_rescheduled: {
    label: "Booking changed",
    email: {
      subject: "Your appointment at {{salon}} has moved",
      body: "Hi {{first_name}},\n\nYour appointment is now on {{date}} at {{time}}.\n{{services}}\n\nManage your booking: {{manage_url}}\n\n{{salon}}",
    },
    sms: { body: "{{salon}}: your appointment is now {{date}} at {{time}}. {{manage_url}}" },
  },
  booking_cancelled: {
    label: "Cancellation",
    email: {
      subject: "Your appointment at {{salon}} has been cancelled",
      body: "Hi {{first_name}},\n\nYour appointment on {{date}} at {{time}} has been cancelled.\n\nBook again any time: {{booking_url}}\n\n{{salon}}",
    },
    sms: { body: "{{salon}}: your appointment on {{date}} at {{time}} is cancelled. Rebook: {{booking_url}}" },
  },
  deposit_request: {
    label: "Deposit request",
    email: {
      subject: "Deposit needed to secure your appointment at {{salon}}",
      body: "Hi {{first_name}},\n\nPlease pay your deposit of {{deposit}} to secure your appointment on {{date}} at {{time}}:\n{{manage_url}}\n\n{{salon}}",
    },
  },
  payment_receipt: {
    label: "Payment receipt",
    email: {
      subject: "Receipt from {{salon}}",
      body: "Hi {{first_name}},\n\nThank you for your payment of {{amount}}.\n\nAppointment: {{date}} at {{time}}\n{{services}}\nRef: {{ref}}\n{{vat_line}}\n\n{{salon}}",
    },
  },
  payment_request: {
    label: "Card payment link",
    email: {
      subject: "Payment for your appointment at {{salon}}",
      body: "Hi {{first_name}},\n\nYou can pay {{amount}} for your appointment on {{date}} at {{time}} securely by card here:\n{{pay_url}}\n\nThank you,\n{{salon}}",
    },
    sms: { body: "{{salon}}: pay {{amount}} for your appointment by card here: {{pay_url}}" },
  },
  review_request: {
    label: "Review request",
    email: {
      subject: "How was your visit to {{salon}}?",
      body: "Hi {{first_name}},\n\nThank you for visiting {{salon}}. We'd love to hear how it went. It only takes a moment:\n{{review_url}}\n\nYour review helps other clients find us.\n\n{{salon}}",
    },
  },
  waitlist_offer: {
    label: "Waitlist opening",
    email: {
      subject: "A space has opened up at {{salon}}",
      body: "Hi {{first_name}},\n\nGood news: a space has opened on {{date}}. Book it before someone else does:\n{{booking_url}}\n\n{{salon}}",
    },
    sms: { body: "{{salon}}: a space opened on {{date}}. Book now: {{booking_url}}" },
  },
};

export function render(tpl: string, vars: Record<string, string>) {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? "");
}

export function appUrl() {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

type ApptRow = {
  id: string; ref: string; starts_at: Date; manage_token: string; deposit_pence: number; total_pence: number;
  customer_id: string | null; first_name: string | null; email: string | null; phone: string | null; accepts_reminders: boolean | null;
  services: string[];
};

async function salonForNotify(db: Db) {
  const s = await db.one<{
    id: string; name: string; slug: string; timezone: string; currency: string; email: string | null; email_reminders: boolean;
    sms_reminders: boolean; reminder_hours: number; cancellation_policy: string | null; plan_code: string; vat_number: string | null;
  }>(`SELECT id, name, slug, timezone, currency, email, email_reminders, sms_reminders, reminder_hours, cancellation_policy, plan_code, vat_number FROM salons WHERE id = app_salon_id()`);
  const plan = await db.one<{ features: string[] }>(`SELECT features FROM plans WHERE code = $1`, [s.plan_code]);
  const ov = await db.query<{ feature: string; enabled: boolean }>(`SELECT feature, enabled FROM salon_feature_overrides`);
  return { ...s, features: resolveFeatures(plan.features, ov) };
}

/**
 * Queue email (and SMS where enabled) for an appointment event. Runs inside the salon's RLS
 * transaction. Messages are rendered now and delivered by the worker.
 */
export async function queueAppointmentNotice(
  db: Db,
  appointmentId: string,
  key: TemplateKey,
  opts: { scheduledFor?: Date; extra?: Record<string, string> } = {},
) {
  const salon = await salonForNotify(db);
  const a = await db.maybe<ApptRow>(
    `SELECT a.id, a.ref, a.starts_at, a.manage_token, a.deposit_pence, a.total_pence, a.customer_id,
            c.first_name, c.email, c.phone, c.accepts_reminders,
            ARRAY(SELECT service_name FROM appointment_items i WHERE i.appointment_id = a.id ORDER BY sort) AS services
       FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = $1`, [appointmentId],
  );
  if (!a || !a.customer_id) return 0;
  if (key === "booking_reminder" && a.accepts_reminders === false) return 0;

  const custom = await db.query<{ channel: "email" | "sms"; subject: string | null; body: string; enabled: boolean }>(
    `SELECT channel, subject, body, enabled FROM notification_templates WHERE key = $1`, [key],
  );
  const vars: Record<string, string> = {
    salon: salon.name,
    first_name: a.first_name ?? "",
    date: fmtDate(a.starts_at, salon.timezone),
    time: fmtTime(a.starts_at, salon.timezone),
    services: a.services.map((s) => `• ${s}`).join("\n"),
    services_short: a.services.join(", "),
    ref: a.ref,
    manage_url: `${appUrl()}/manage/${a.manage_token}`,
    review_url: `${appUrl()}/manage/${a.manage_token}?review=1#review`,
    booking_url: `${appUrl()}/${salon.slug}`,
    policy: salon.cancellation_policy ?? "",
    deposit: money(a.deposit_pence, salon.currency),
    deposit_line: a.deposit_pence > 0 ? `Deposit paid: ${money(a.deposit_pence, salon.currency)}\n\n` : "",
    vat_line: salon.vat_number ? `VAT no. ${salon.vat_number}` : "",
    ...opts.extra,
  };
  const def = DEFAULT_TEMPLATES[key];
  let queued = 0;
  const scheduled = opts.scheduledFor ?? new Date();

  const channels: ("email" | "sms")[] = [];
  if (salon.features.has("email_notifications") && a.email && (key !== "booking_reminder" || salon.email_reminders)) channels.push("email");
  const smsKeys: TemplateKey[] = ["payment_request", "booking_reminder", "booking_rescheduled", "booking_cancelled", "waitlist_offer", "booking_confirmed"];
  if (salon.features.has("sms_notifications") && salon.sms_reminders && smsKeys.includes(key) && def.sms && toE164(a.phone)) {
    // SMS confirmations only for confirmations of bookings made by the salon would be noisy: limit to reminders & changes
    if (key !== "booking_confirmed") channels.push("sms");
  }
  for (const ch of channels) {
    const c = custom.find((x) => x.channel === ch);
    if (c && !c.enabled) continue;
    const tpl = c ? { subject: c.subject ?? undefined, body: c.body } : ch === "email" ? def.email : def.sms!;
    await db.query(
      `INSERT INTO notifications (salon_id, customer_id, appointment_id, key, channel, to_address, subject, body, scheduled_for)
       VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7, $8)`,
      [a.customer_id, a.id, key, ch, ch === "email" ? a.email : toE164(a.phone), tpl.subject ? render(tpl.subject, vars) : null, render(tpl.body, vars), scheduled],
    );
    queued++;
  }
  return queued;
}

/** Queue the standard confirmation and reminder for a booked appointment. */
export async function scheduleBookingMessages(db: Db, appointmentId: string, opts: { confirm: boolean }) {
  const s = await db.one<{ reminder_hours: number }>(`SELECT reminder_hours FROM salons WHERE id = app_salon_id()`);
  const a = await db.one<{ starts_at: Date }>(`SELECT starts_at FROM appointments WHERE id = $1`, [appointmentId]);
  if (opts.confirm) await queueAppointmentNotice(db, appointmentId, "booking_confirmed");
  const remindAt = new Date(a.starts_at.getTime() - s.reminder_hours * 3600_000);
  if (remindAt.getTime() > Date.now() + 30 * 60_000) {
    await queueAppointmentNotice(db, appointmentId, "booking_reminder", { scheduledFor: remindAt });
  }
}

export async function cancelQueued(db: Db, appointmentId: string, keys?: TemplateKey[]) {
  await db.query(
    `UPDATE notifications SET status = 'cancelled' WHERE appointment_id = $1 AND status = 'queued' AND ($2::text[] IS NULL OR key = ANY($2))`,
    [appointmentId, keys ?? null],
  );
}

// ------------------------------------------------------------------ delivery (worker)

/** Deliver due notifications. Safe to run concurrently (SKIP LOCKED). Returns count processed. */
export async function deliverDueNotifications(limit = 50) {
  const batch = await systemTx((db) =>
    db.query<{ id: string; salon_id: string; channel: "email" | "sms"; to_address: string; subject: string | null; body: string; salon_name: string; salon_email: string | null }>(
      `UPDATE notifications n SET status = 'sending', attempts = attempts + 1
         FROM salons s
        WHERE s.id = n.salon_id AND n.id IN (
          SELECT id FROM notifications WHERE status = 'queued' AND scheduled_for <= now()
           ORDER BY scheduled_for LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING n.id, n.salon_id, n.channel, n.to_address, n.subject, n.body, s.name AS salon_name, s.email AS salon_email`, [limit],
    ),
  );
  for (const n of batch) {
    try {
      if (n.channel === "sms") {
        const credit = await system.maybe(`UPDATE salons SET sms_credits = sms_credits - 1 WHERE id = $1 AND sms_credits > 0 RETURNING id`, [n.salon_id]);
        if (!credit) {
          await system.query(`UPDATE notifications SET status = 'skipped', error = 'No SMS credits remaining' WHERE id = $1`, [n.id]);
          continue;
        }
        const r = await smsProvider().send({ to: n.to_address, body: n.body });
        await system.query(`UPDATE notifications SET status = 'sent', sent_at = now(), provider_ref = $2 WHERE id = $1`, [n.id, r.providerRef]);
      } else {
        const r = await emailProvider().send({ to: n.to_address, subject: n.subject ?? n.salon_name, text: n.body, fromName: n.salon_name, replyTo: n.salon_email ?? undefined });
        await system.query(`UPDATE notifications SET status = 'sent', sent_at = now(), provider_ref = $2 WHERE id = $1`, [n.id, r.providerRef]);
      }
    } catch (e) {
      await system.query(
        `UPDATE notifications SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
           scheduled_for = now() + interval '5 minutes', error = $2 WHERE id = $1`, [n.id, (e as Error).message.slice(0, 500)],
      );
      if (n.channel === "sms") await system.query(`UPDATE salons SET sms_credits = sms_credits + 1 WHERE id = $1`, [n.salon_id]);
    }
  }
  return batch.length;
}


/** Ask the client for a review a couple of hours after their appointment ends (once per appointment). */
export async function queueReviewRequest(db: Db, appointmentId: string) {
  const s = await db.one<{ review_requests: boolean }>(`SELECT review_requests FROM salons WHERE id = app_salon_id()`);
  if (!s.review_requests) return 0;
  const already = await db.maybe(`SELECT 1 FROM notifications WHERE appointment_id = $1 AND key = 'review_request' AND status <> 'cancelled'`, [appointmentId]);
  if (already) return 0;
  const a = await db.one<{ ends_at: Date }>(`SELECT ends_at FROM appointments WHERE id = $1`, [appointmentId]);
  const when = new Date(Math.max(Date.now(), a.ends_at.getTime()) + 2 * 3600_000);
  return queueAppointmentNotice(db, appointmentId, "review_request", { scheduledFor: when });
}
