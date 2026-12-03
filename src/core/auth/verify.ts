import { system, systemTx } from "../db";
import { randomToken, sha256 } from "../crypto";
import { emailProvider } from "../notify/providers";
import { UserError } from "../errors";

export async function sendEmailVerification(userId: string) {
  const u = await system.one<{ email: string; name: string; email_verified_at: Date | null }>(`SELECT email, name, email_verified_at FROM users WHERE id = $1`, [userId]);
  if (u.email_verified_at) return;
  const token = randomToken();
  await system.query(`INSERT INTO auth_tokens (id, user_id, purpose, expires_at) VALUES ($1,$2,'email_verify', now() + interval '3 days')`, [sha256(token), userId]);
  const link = `${process.env.APP_URL ?? "http://localhost:3000"}/verify-email/${token}`;
  await emailProvider().send({
    to: u.email, subject: "Confirm your email address",
    text: `Hi ${u.name},\n\nPlease confirm your email address:\n${link}\n\nThanks,\nWebnificent`,
  });
}

/**
 * Marks the email verified and links the account to customer records with the same email in every
 * salon, so the customer portal can show their bookings. Linking happens only after verification,
 * so nobody can see someone else's history by registering with their address.
 */
export async function verifyEmail(token: string) {
  return systemTx(async (db) => {
    const t = await db.maybe<{ user_id: string }>(
      `UPDATE auth_tokens SET used_at = now() WHERE id = $1 AND purpose = 'email_verify' AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
      [sha256(token)],
    );
    if (!t) throw new UserError("This link is invalid or has expired.");
    const u = await db.one<{ email: string }>(`UPDATE users SET email_verified_at = now() WHERE id = $1 RETURNING email`, [t.user_id]);
    await db.query(`UPDATE customers SET user_id = $1 WHERE email = $2 AND user_id IS NULL AND anonymised_at IS NULL`, [t.user_id, u.email]);
    return t.user_id;
  });
}
