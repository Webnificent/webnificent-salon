"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, safe, str, bool } from "@/core/action";
import { authenticate, createUser, requestPasswordReset, resetPassword, verifyMfaForUser } from "@/core/auth/service";
import { clientIp, createSession, destroySession, getSession, requireUser } from "@/core/auth/session";
import { system } from "@/core/db";
import { UserError } from "@/core/errors";
import { createSalonWithOwner } from "@/salon/signup";
import { sendEmailVerification } from "@/core/auth/verify";
import { safeNext } from "@/core/auth/next";


export async function loginAction(_: ActionState, f: FormData): Promise<ActionState> {
  let dest = "/app";
  const r = await safe(async () => {
    const res = await authenticate(str(f, "email"), String(f.get("password") ?? ""), await clientIp());
    if ("error" in res) throw new UserError(res.error);
    await createSession(res.userId, { mfaPending: res.mfaRequired });
    const u = await system.one<{ is_super_admin: boolean }>(`SELECT is_super_admin FROM users WHERE id = $1`, [res.userId]);
    const next = safeNext(str(f, "next"), u.is_super_admin ? "/admin" : "/app");
    dest = res.mfaRequired ? `/login/mfa?next=${encodeURIComponent(next)}` : next;
  });
  if (r?.error) return r;
  redirect(dest);
}

export async function mfaAction(_: ActionState, f: FormData): Promise<ActionState> {
  const s = await getSession();
  if (!s) redirect("/login");
  const ok = await verifyMfaForUser(s.userId, str(f, "code"));
  if (!ok) return { error: "That code didn't match. Check your authenticator app and try again." };
  await system.query(`UPDATE sessions SET mfa_pending = false WHERE id = $1`, [s.sessionId]);
  redirect(safeNext(str(f, "next"), s.isSuperAdmin ? "/admin" : "/app"));
}

export async function forgotAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const email = str(f, "email");
    if (!email) throw new UserError("Enter your email address.");
    const link = await requestPasswordReset(email);
    const dev = process.env.NODE_ENV !== "production" && process.env.EMAIL_PROVIDER !== "resend" && link;
    return { ok: `If an account exists for ${email}, we've emailed a reset link.${dev ? ` (Development mode: ${link})` : ""}` };
  });
}

export async function resetAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await safe(async () => {
    if (f.get("password") !== f.get("confirm")) throw new UserError("Passwords don't match.");
    await resetPassword(str(f, "token"), String(f.get("password")));
  });
  if (r?.error) return r;
  redirect("/login?reset=1");
}

export async function signupAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await safe(async () => {
    if (!bool(f, "terms")) throw new UserError("Please accept the terms to continue.");
    const res = await createSalonWithOwner({
      salonName: str(f, "salonName"), slug: str(f, "slug"), ownerName: str(f, "ownerName"), email: str(f, "email"),
      password: String(f.get("password") ?? ""), phone: str(f, "phone"), planCode: str(f, "plan") || "starter",
      starterServices: bool(f, "starterServices"),
    }, { ip: await clientIp() });
    await createSession(res.userId, { mfaPending: false, activeSalonId: res.salonId });
    await sendEmailVerification(res.userId).catch(() => {});
  });
  if (r?.error) return r;
  redirect("/app?welcome=1");
}

export async function addSalonAction(_: ActionState, f: FormData): Promise<ActionState> {
  const user = await requireUser();
  let salonId = "";
  const r = await safe(async () => {
    const res = await createSalonWithOwner({
      salonName: str(f, "salonName"), slug: str(f, "slug"), ownerName: user.name, email: user.email, password: "unused-password-1",
      planCode: str(f, "plan") || "starter", starterServices: true,
    }, { existingUserId: user.userId, ip: await clientIp() });
    salonId = res.salonId;
  });
  if (r?.error) return r;
  await system.query(`UPDATE sessions SET active_salon_id = $2 WHERE id = $1`, [user.sessionId, salonId]);
  redirect("/app?welcome=1");
}

const customerSignup = z.object({
  name: z.string().trim().min(2, "Enter your name"),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  phone: z.string().trim().max(30).optional(),
  password: z.string().min(10, "Password must be at least 10 characters"),
});

/** Customer portal account (not a salon member). */
export async function customerSignupAction(_: ActionState, f: FormData): Promise<ActionState> {
  const r = await safe(async () => {
    const input = customerSignup.parse({ name: str(f, "name"), email: str(f, "email"), phone: str(f, "phone"), password: String(f.get("password") ?? "") });
    const id = await createUser(input);
    await createSession(id, { mfaPending: false });
    await sendEmailVerification(id);
  });
  if (r?.error) return r;
  redirect(safeNext(str(f, "next"), "/"));
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}
