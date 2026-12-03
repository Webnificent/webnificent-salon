/**
 * Email and SMS provider adapters. Selected by EMAIL_PROVIDER / SMS_PROVIDER.
 *   console (default): logs the message; used in development and tests.
 *   resend:  EMAIL via Resend (RESEND_API_KEY, EMAIL_FROM)
 *   twilio:  SMS via Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM)
 */
export type EmailMessage = { to: string; subject: string; text: string; html?: string; replyTo?: string; fromName?: string };
export type SmsMessage = { to: string; body: string };
export type SendResult = { providerRef: string };

export interface EmailProvider { name: string; send(m: EmailMessage): Promise<SendResult> }
export interface SmsProvider { name: string; send(m: SmsMessage): Promise<SendResult> }

const sent: { channel: "email" | "sms"; to: string; subject?: string; body: string; at: Date }[] = [];
/** In-memory log of console-provider messages (dev/test only). */
export function consoleOutbox() { return sent; }

const consoleEmail: EmailProvider = {
  name: "console",
  async send(m) {
    sent.push({ channel: "email", to: m.to, subject: m.subject, body: m.text, at: new Date() });
    if (process.env.NODE_ENV !== "test") console.log(`[email:console] to=${m.to} subject=${JSON.stringify(m.subject)}\n${m.text}\n`);
    return { providerRef: `console-${Date.now()}-${sent.length}` };
  },
};

const consoleSms: SmsProvider = {
  name: "console",
  async send(m) {
    sent.push({ channel: "sms", to: m.to, body: m.body, at: new Date() });
    if (process.env.NODE_ENV !== "test") console.log(`[sms:console] to=${m.to}\n${m.body}\n`);
    return { providerRef: `console-${Date.now()}-${sent.length}` };
  },
};

const resend: EmailProvider = {
  name: "resend",
  async send(m) {
    const from = `${m.fromName ?? "Webnificent"} <${process.env.EMAIL_FROM}>`;
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html, reply_to: m.replyTo }),
    });
    if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return { providerRef: ((await r.json()) as { id: string }).id };
  },
};

const twilio: SmsProvider = {
  name: "twilio",
  async send(m) {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: m.to, From: process.env.TWILIO_FROM!, Body: m.body }),
    });
    if (!r.ok) throw new Error(`Twilio ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return { providerRef: ((await r.json()) as { sid: string }).sid };
  },
};

export function emailProvider(): EmailProvider {
  return process.env.EMAIL_PROVIDER === "resend" ? resend : consoleEmail;
}
export function smsProvider(): SmsProvider {
  return process.env.SMS_PROVIDER === "twilio" ? twilio : consoleSms;
}

/** Normalise UK-style numbers to E.164 for SMS. Returns null if unusable. */
export function toE164(phone: string | null | undefined, defaultCountry = "44"): string | null {
  if (!phone) return null;
  let p = phone.replace(/[^\d+]/g, "");
  if (p.startsWith("00")) p = "+" + p.slice(2);
  if (p.startsWith("0")) p = `+${defaultCountry}${p.slice(1)}`;
  if (!p.startsWith("+")) p = `+${defaultCountry}${p}`;
  return /^\+\d{8,15}$/.test(p) ? p : null;
}
