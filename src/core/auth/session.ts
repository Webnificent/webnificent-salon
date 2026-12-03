import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { system } from "../db";
import { randomToken, sha256 } from "../crypto";
import { UserError } from "../errors";

export const SESSION_COOKIE = "wn_session";
const SESSION_DAYS = 14;

export type SessionUser = {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  isSuperAdmin: boolean;
  mfaEnabled: boolean;
  mfaPending: boolean;
  activeSalonId: string | null;
  /** view-only demo session: every change is refused */
  readOnly: boolean;
};

export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0].trim() || h.get("x-real-ip") || null;
}

export async function createSession(userId: string, opts: { mfaPending: boolean; activeSalonId?: string | null; readOnly?: boolean }) {
  const token = randomToken();
  const h = await headers();
  await system.query(
    `INSERT INTO sessions (id, user_id, mfa_pending, active_salon_id, user_agent, ip, expires_at, read_only)
     VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval, $8)`,
    [sha256(token), userId, opts.mfaPending, opts.activeSalonId ?? null, h.get("user-agent")?.slice(0, 300) ?? null, await clientIp(), String(SESSION_DAYS), opts.readOnly ?? false],
  );
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export const getSession = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = await system.maybe<{
    id: string; user_id: string; email: string; name: string; is_super_admin: boolean;
    mfa_enabled: boolean; mfa_pending: boolean; active_salon_id: string | null; read_only: boolean;
  }>(
    `SELECT s.id, s.user_id, u.email, u.name, u.is_super_admin, u.mfa_enabled, s.mfa_pending, s.active_salon_id, s.read_only
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  if (!row) return null;
  return {
    sessionId: row.id, userId: row.user_id, email: row.email, name: row.name, isSuperAdmin: row.is_super_admin,
    mfaEnabled: row.mfa_enabled, mfaPending: row.mfa_pending, activeSalonId: row.active_salon_id, readOnly: row.read_only,
  };
});

/** A fully authenticated user (MFA completed). Redirects to login otherwise. */
export async function requireUser(next?: string) {
  const s = await getSession();
  if (!s) redirect(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  if (s.mfaPending) redirect("/login/mfa");
  return s;
}

export async function requireSuperAdmin() {
  const s = await requireUser("/admin");
  if (!s.isSuperAdmin) redirect("/app");
  if (!s.mfaEnabled && process.env.NODE_ENV === "production") redirect("/account/security?require=mfa");
  return s;
}

export async function setActiveSalon(sessionId: string, salonId: string | null) {
  await system.query(`UPDATE sessions SET active_salon_id = $2 WHERE id = $1`, [sessionId, salonId]);
}

export async function destroySession() {
  const c = await cookies();
  const token = c.get(SESSION_COOKIE)?.value;
  if (token) await system.query(`DELETE FROM sessions WHERE id = $1`, [sha256(token)]);
  c.delete(SESSION_COOKIE);
}

export const DEMO_READ_ONLY_MESSAGE = "This is a view-only demo, so changes aren't saved. Start a free trial to try it with your own salon.";

/** Refuse changes from view-only (demo) sessions. Call at the top of every action that writes. */
export function assertWritable(u: Pick<SessionUser, "readOnly">) {
  if (u.readOnly) throw new UserError(DEMO_READ_ONLY_MESSAGE, "read_only");
}
