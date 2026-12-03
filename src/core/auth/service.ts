import { system, systemTx } from "../db";
import { UserError } from "../errors";
import { randomToken, sha256 } from "../crypto";
import { emailProvider } from "../notify/providers";
import { hashPassword, verifyPassword } from "./password";
import { checkTotp, openSecret } from "./mfa";
import { audit } from "../audit";

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

export type LoginResult = { userId: string; mfaRequired: boolean } | { error: string };

export async function authenticate(emailRaw: string, password: string, ip: string | null): Promise<LoginResult> {
  const email = emailRaw.trim().toLowerCase();
  const u = await system.maybe<{ id: string; password_hash: string | null; mfa_enabled: boolean; locked_until: Date | null }>(
    `SELECT id, password_hash, mfa_enabled, locked_until FROM users WHERE email = $1`, [email],
  );
  if (u?.locked_until && u.locked_until > new Date()) {
    return { error: `Too many failed attempts. Try again after ${u.locked_until.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.` };
  }
  const ok = await verifyPassword(u?.password_hash ?? null, password);
  if (!u || !ok) {
    if (u) {
      await system.query(
        `UPDATE users SET failed_logins = failed_logins + 1,
           locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + ($3 || ' minutes')::interval ELSE locked_until END
         WHERE id = $1`, [u.id, MAX_FAILS, String(LOCK_MINUTES)],
      );
      await audit(system, { salonId: null, actorUserId: u.id, action: "auth.login_failed", ip });
    }
    return { error: "Email or password is incorrect." };
  }
  await system.query(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`, [u.id]);
  await audit(system, { salonId: null, actorUserId: u.id, action: "auth.login", ip });
  return { userId: u.id, mfaRequired: u.mfa_enabled };
}

export async function verifyMfaForUser(userId: string, code: string) {
  const u = await system.one<{ mfa_secret: string | null }>(`SELECT mfa_secret FROM users WHERE id = $1`, [userId]);
  if (!u.mfa_secret) return false;
  return checkTotp(openSecret(u.mfa_secret), code);
}

export async function createUser(input: { email: string; name: string; password?: string; phone?: string | null }) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Enter a valid email address.");
  const existing = await system.maybe(`SELECT 1 FROM users WHERE email = $1`, [email]);
  if (existing) throw new UserError("An account with this email already exists. Please sign in instead.", "email_taken");
  const pw = input.password ? await hashPassword(input.password) : null;
  const row = await system.one<{ id: string }>(
    `INSERT INTO users (email, name, phone, password_hash) VALUES ($1,$2,$3,$4) RETURNING id`,
    [email, input.name.trim(), input.phone ?? null, pw],
  );
  return row.id;
}

function appUrl() {
  return process.env.APP_URL ?? "http://localhost:3000";
}

/** Creates a single-use token and emails a reset link. Always succeeds (no account enumeration). */
export async function requestPasswordReset(emailRaw: string) {
  const email = emailRaw.trim().toLowerCase();
  const u = await system.maybe<{ id: string; name: string }>(`SELECT id, name FROM users WHERE email = $1`, [email]);
  if (!u) return null;
  const token = randomToken();
  await system.query(
    `INSERT INTO auth_tokens (id, user_id, purpose, expires_at) VALUES ($1,$2,'password_reset', now() + interval '1 hour')`,
    [sha256(token), u.id],
  );
  const link = `${appUrl()}/reset-password/${token}`;
  await emailProvider().send({
    to: email,
    subject: "Reset your Webnificent password",
    text: `Hi ${u.name},\n\nUse this link to set a new password. It expires in one hour.\n\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
  });
  return link;
}

export async function resetPassword(token: string, newPassword: string) {
  const hashed = await hashPassword(newPassword);
  return systemTx(async (db) => {
    const t = await db.maybe<{ user_id: string }>(
      `UPDATE auth_tokens SET used_at = now()
        WHERE id = $1 AND purpose = 'password_reset' AND used_at IS NULL AND expires_at > now()
        RETURNING user_id`, [sha256(token)],
    );
    if (!t) throw new UserError("This reset link is invalid or has expired.");
    await db.query(`UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1`, [t.user_id, hashed]);
    await db.query(`DELETE FROM sessions WHERE user_id = $1`, [t.user_id]);
    await audit(db, { salonId: null, actorUserId: t.user_id, action: "auth.password_reset" });
    return t.user_id;
  });
}
