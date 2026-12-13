import { createHmac } from "node:crypto";
import { DateTime } from "luxon";
import { type Db, system, withTenant } from "@/core/db";
import { UserError } from "@/core/errors";
import { safeEqual } from "@/core/crypto";
import { resolveFeatures } from "@/core/features";
import { toE164 } from "@/core/notify/providers";
import { appUrl, render } from "./notifications";
import { money } from "./time";

/**
 * Marketing tools: offer codes for online booking, one-off campaigns to a chosen group of clients,
 * and automatic win-back and birthday messages. Marketing messages only go to clients who opted in
 * to marketing on that channel, and every message carries a one-click unsubscribe link.
 */

// ------------------------------------------------------------------ offers

export type Offer = {
  id: string; code: string; description: string | null; kind: "percent" | "fixed"; value: number; min_spend_pence: number;
  starts_on: string | null; ends_on: string | null; max_uses: number | null; uses: number; new_clients_only: boolean; active: boolean;
};

export function describeOffer(o: Pick<Offer, "kind" | "value" | "min_spend_pence">, currency = "GBP") {
  const what = o.kind === "percent" ? `${o.value}% off` : `${money(o.value, currency)} off`;
  return o.min_spend_pence > 0 ? `${what} when you spend ${money(o.min_spend_pence, currency)} or more` : what;
}

/** Work out an offer's discount for a booking, or explain why it can't be used. */
export function offerDiscount(o: Offer, subtotalPence: number, isNewClient: boolean, today: string): { pence: number } | { error: string } {
  if (!o.active) return { error: "That offer code has ended." };
  if (o.starts_on && today < o.starts_on) return { error: "That offer hasn't started yet." };
  if (o.ends_on && today > o.ends_on) return { error: "That offer code has expired." };
  if (o.max_uses != null && o.uses >= o.max_uses) return { error: "That offer has been fully used." };
  if (o.new_clients_only && !isNewClient) return { error: "That offer is for new clients only." };
  if (subtotalPence < o.min_spend_pence) return { error: `That offer needs a spend of ${money(o.min_spend_pence)} or more.` };
  const pence = o.kind === "percent" ? Math.round((subtotalPence * o.value) / 100) : Math.min(o.value, subtotalPence);
  return { pence };
}

export async function findOffer(db: Db, code: string) {
  const c = code.trim();
  if (!/^[A-Za-z0-9_-]{3,24}$/.test(c)) return null;
  return db.maybe<Offer>(`SELECT * FROM offers WHERE code = $1`, [c]);
}

// ------------------------------------------------------------------ audiences

export type Audience = "all" | "lapsed" | "recent" | "never_booked_online";
export const AUDIENCE_LABEL: Record<Audience, string> = {
  all: "All clients who said yes to marketing",
  lapsed: "Clients who haven't visited for a while",
  recent: "Clients who visited in the last 8 weeks",
  never_booked_online: "Clients who have never booked online",
};

function audienceSql(channel: "email" | "sms", audience: Audience, lapsedWeeks: number) {
  const consent = channel === "email" ? `c.accepts_email_marketing AND c.email IS NOT NULL` : `c.accepts_sms_marketing AND c.phone IS NOT NULL`;
  const base = `c.anonymised_at IS NULL AND ${consent}`;
  const last = `(SELECT max(a.starts_at) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'completed')`;
  const upcoming = `EXISTS (SELECT 1 FROM appointments a WHERE a.customer_id = c.id AND a.starts_at > now() AND a.status IN ('booked','confirmed','pending_payment'))`;
  switch (audience) {
    case "lapsed": return { where: `${base} AND ${last} < now() - make_interval(weeks => $1::int) AND NOT ${upcoming}`, params: [lapsedWeeks] };
    case "recent": return { where: `${base} AND ${last} >= now() - interval '8 weeks'`, params: [] };
    case "never_booked_online": return { where: `${base} AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.customer_id = c.id AND a.source = 'online')`, params: [] };
    default: return { where: base, params: [] };
  }
}

export async function audienceCount(db: Db, channel: "email" | "sms", audience: Audience, lapsedWeeks = 8) {
  const q = audienceSql(channel, audience, lapsedWeeks);
  const rows = await db.query<{ id: string; phone: string | null }>(`SELECT c.id, c.phone FROM customers c WHERE ${q.where}`, q.params);
  return channel === "sms" ? rows.filter((r) => toE164(r.phone)).length : rows.length;
}

// ------------------------------------------------------------------ unsubscribe links

function sign(customerId: string) {
  return createHmac("sha256", `wn-unsub:${process.env.SESSION_SECRET ?? ""}`).update(customerId).digest("base64url").slice(0, 32);
}
export const unsubscribeToken = (customerId: string) => `${customerId}.${sign(customerId)}`;
export function verifyUnsubscribeToken(token: string) {
  const [id, sig] = token.split(".");
  if (!id || !sig || !/^[0-9a-f-]{36}$/.test(id)) return null;
  return safeEqual(sig, sign(id)) ? id : null;
}

export async function unsubscribe(customerId: string) {
  const c = await system.maybe<{ salon_id: string }>(`SELECT salon_id FROM customers WHERE id = $1`, [customerId]);
  if (!c) return null;
  await system.query(`UPDATE customers SET accepts_email_marketing = false, accepts_sms_marketing = false, consent_recorded_at = now() WHERE id = $1`, [customerId]);
  await system.query(`UPDATE notifications SET status = 'cancelled' WHERE customer_id = $1 AND status = 'queued' AND key IN ('campaign','winback','birthday')`, [customerId]);
  return (await system.one<{ name: string }>(`SELECT name FROM salons WHERE id = $1`, [c.salon_id])).name;
}

// ------------------------------------------------------------------ sending

type Recipient = { id: string; first_name: string; email: string | null; phone: string | null };

async function queueMarketing(
  db: Db,
  r: Recipient,
  m: { key: "campaign" | "winback" | "birthday"; channel: "email" | "sms"; subject: string | null; body: string; campaignId?: string | null; offer?: Offer | null; scheduledFor?: Date },
) {
  const salon = await db.one<{ name: string; slug: string; currency: string }>(`SELECT name, slug, currency FROM salons WHERE id = app_salon_id()`);
  const bookingUrl = `${appUrl()}/${salon.slug}${m.offer ? `?offer=${encodeURIComponent(m.offer.code)}` : ""}`;
  const unsub = `${appUrl()}/unsubscribe/${unsubscribeToken(r.id)}`;
  const vars = {
    first_name: r.first_name, salon: salon.name, booking_url: bookingUrl,
    offer_code: m.offer?.code ?? "", offer: m.offer ? describeOffer(m.offer, salon.currency) : "",
  };
  const to = m.channel === "email" ? r.email : toE164(r.phone);
  if (!to) return 0;
  let body = render(m.body, vars);
  if (!/\{\{\s*booking_url\s*\}\}/.test(m.body)) body += m.channel === "email" ? `\n\nBook online: ${bookingUrl}` : ` Book: ${bookingUrl}`;
  body += m.channel === "email" ? `\n\n—\nYou're receiving this because you said yes to news from ${salon.name}. Unsubscribe: ${unsub}` : ` Opt out: ${unsub}`;
  await db.query(
    `INSERT INTO notifications (salon_id, customer_id, key, channel, to_address, subject, body, scheduled_for, campaign_id)
     VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7, $8)`,
    [r.id, m.key, m.channel, to, m.subject ? render(m.subject, vars) : null, body, m.scheduledFor ?? new Date(), m.campaignId ?? null]);
  return 1;
}

/** Send a saved campaign now to everyone in its audience. Returns how many messages were queued. */
export async function sendCampaign(db: Db, campaignId: string) {
  const c = await db.maybe<{ id: string; channel: "email" | "sms"; audience: Audience; lapsed_weeks: number | null; subject: string | null; body: string; offer_id: string | null; sent_at: Date | null }>(
    `SELECT * FROM campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
  if (!c) throw new UserError("Campaign not found.");
  if (c.sent_at) throw new UserError("This campaign has already been sent.");
  const offer = c.offer_id ? await db.maybe<Offer>(`SELECT * FROM offers WHERE id = $1`, [c.offer_id]) : null;
  const q = audienceSql(c.channel, c.audience, c.lapsed_weeks ?? 8);
  const people = await db.query<Recipient>(`SELECT c.id, c.first_name, c.email, c.phone FROM customers c WHERE ${q.where} LIMIT 5000`, q.params);
  if (people.length === 0) throw new UserError("Nobody in this group has said yes to marketing yet.");
  if (c.channel === "sms") {
    const credits = await db.one<{ sms_credits: number }>(`SELECT sms_credits FROM salons WHERE id = app_salon_id()`);
    if (credits.sms_credits < people.length) throw new UserError(`You need ${people.length} SMS credits for this and have ${credits.sms_credits}. Buy more under Plan & billing.`);
  }
  let n = 0;
  for (const p of people) n += await queueMarketing(db, p, { key: "campaign", channel: c.channel, subject: c.subject, body: c.body, campaignId: c.id, offer });
  await db.query(`UPDATE campaigns SET sent_at = now(), recipients = $2 WHERE id = $1`, [c.id, n]);
  return n;
}

export const WINBACK_DEFAULT = {
  subject: "We miss you at {{salon}}",
  body: "Hi {{first_name}},\n\nIt's been a while since your last visit and we'd love to see you again.{{offer_line}}\n\nBook a time that suits you: {{booking_url}}\n\n{{salon}}",
};
export const BIRTHDAY_DEFAULT = {
  subject: "Happy birthday from {{salon}}!",
  body: "Hi {{first_name}},\n\nHappy birthday from all of us at {{salon}}!{{offer_line}}\n\nTreat yourself: {{booking_url}}\n\n{{salon}}",
};

/**
 * Automatic messages, checked by the background worker: "we miss you" to opted-in clients whose last
 * visit was N weeks ago with nothing booked, and birthday wishes on the day. Each client gets each at
 * most once per period. Sent in the salon's daytime only.
 */
export async function runMarketingAutomations() {
  const salons = await system.query<{ id: string; timezone: string; plan_code: string }>(
    `SELECT id, timezone, plan_code FROM salons WHERE (winback_enabled OR birthday_enabled) AND subscription_status IN ('trialing','active','past_due')`);
  let queued = 0;
  for (const s of salons) {
    const hour = DateTime.now().setZone(s.timezone).hour;
    if (hour < 9 || hour >= 19) continue;
    queued += await withTenant(s.id, null, async (db) => {
      const plan = await db.one<{ features: string[] }>(`SELECT features FROM plans WHERE code = $1`, [s.plan_code]);
      const ov = await db.query<{ feature: string; enabled: boolean }>(`SELECT feature, enabled FROM salon_feature_overrides`);
      if (!resolveFeatures(plan.features, ov).has("marketing")) return 0;
      const cfg = await db.one<{ winback_enabled: boolean; winback_weeks: number; winback_offer_id: string | null; birthday_enabled: boolean; birthday_offer_id: string | null; currency: string }>(
        `SELECT winback_enabled, winback_weeks, winback_offer_id, birthday_enabled, birthday_offer_id, currency FROM salons WHERE id = app_salon_id()`);
      let n = 0;
      const offerLine = async (id: string | null) => {
        const o = id ? await db.maybe<Offer>(`SELECT * FROM offers WHERE id = $1 AND active`, [id]) : null;
        return { offer: o, line: o ? `\n\nAs a thank you, here's ${describeOffer(o, cfg.currency)} your next visit with code ${o.code}.` : "" };
      };
      if (cfg.winback_enabled) {
        const { offer, line } = await offerLine(cfg.winback_offer_id);
        const q = audienceSql("email", "lapsed", cfg.winback_weeks);
        const people = await db.query<Recipient>(
          `SELECT c.id, c.first_name, c.email, c.phone FROM customers c WHERE ${q.where}
             AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.customer_id = c.id AND n.key = 'winback' AND n.created_at > now() - make_interval(weeks => $1::int))
           LIMIT 200`, q.params);
        for (const p of people) n += await queueMarketing(db, p, { key: "winback", channel: "email", subject: WINBACK_DEFAULT.subject, body: WINBACK_DEFAULT.body.replace("{{offer_line}}", line), offer });
      }
      if (cfg.birthday_enabled) {
        const { offer, line } = await offerLine(cfg.birthday_offer_id);
        const today = DateTime.now().setZone(s.timezone);
        const people = await db.query<Recipient>(
          `SELECT c.id, c.first_name, c.email, c.phone FROM customers c
            WHERE c.anonymised_at IS NULL AND c.accepts_email_marketing AND c.email IS NOT NULL AND c.birthday IS NOT NULL
              AND extract(month FROM c.birthday) = $1 AND extract(day FROM c.birthday) = $2
              AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.customer_id = c.id AND n.key = 'birthday' AND n.created_at > now() - interval '300 days')
            LIMIT 200`, [today.month, today.day]);
        for (const p of people) n += await queueMarketing(db, p, { key: "birthday", channel: "email", subject: BIRTHDAY_DEFAULT.subject, body: BIRTHDAY_DEFAULT.body.replace("{{offer_line}}", line), offer });
      }
      return n;
    });
  }
  return queued;
}
