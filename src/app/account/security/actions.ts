"use server";
import { assertWritable } from "@/core/auth/session";

import { revalidatePath } from "next/cache";
import { type ActionState, safe, str } from "@/core/action";
import { requireUser } from "@/core/auth/session";
import { system } from "@/core/db";
import { UserError } from "@/core/errors";
import { checkTotp, newMfaSecret, openSecret, sealSecret } from "@/core/auth/mfa";
import { hashPassword, verifyPassword } from "@/core/auth/password";
import { audit } from "@/core/audit";
import { cookies } from "next/headers";

export async function startMfaAction(): Promise<ActionState> {
  return safe(async () => {
    const u = await requireUser();
    assertWritable(u);
    const secret = newMfaSecret();
    // pending secret lives in a short-lived httpOnly cookie, sealed, until confirmed with a code
    (await cookies()).set("wn_mfa_setup", sealSecret(secret), { httpOnly: true, sameSite: "strict", maxAge: 600, path: "/account", secure: process.env.NODE_ENV === "production" });
    await audit(system, { salonId: null, actorUserId: u.userId, action: "mfa.setup_started" });
    revalidatePath("/account/security");
    return { ok: "Scan the code below." };
  });
}

export async function confirmMfaAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const u = await requireUser();
    assertWritable(u);
    const c = (await cookies()).get("wn_mfa_setup")?.value;
    if (!c) throw new UserError("Setup expired. Start again.");
    const secret = openSecret(c);
    if (!(await checkTotp(secret, str(f, "code")))) throw new UserError("That code didn't match. Try the newest code.");
    await system.query(`UPDATE users SET mfa_secret = $2, mfa_enabled = true WHERE id = $1`, [u.userId, sealSecret(secret)]);
    (await cookies()).delete({ name: "wn_mfa_setup", path: "/account" });
    await audit(system, { salonId: null, actorUserId: u.userId, action: "mfa.enabled" });
    revalidatePath("/account/security");
    return { ok: "Two-step verification is on." };
  });
}

export async function disableMfaAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const u = await requireUser();
    assertWritable(u);
    const row = await system.one<{ password_hash: string | null; mfa_secret: string | null }>(`SELECT password_hash, mfa_secret FROM users WHERE id = $1`, [u.userId]);
    if (!(await verifyPassword(row.password_hash, String(f.get("password") ?? "")))) throw new UserError("Password is incorrect.");
    if (row.mfa_secret && !(await checkTotp(openSecret(row.mfa_secret), str(f, "code")))) throw new UserError("Code is incorrect.");
    await system.query(`UPDATE users SET mfa_secret = NULL, mfa_enabled = false WHERE id = $1`, [u.userId]);
    await audit(system, { salonId: null, actorUserId: u.userId, action: "mfa.disabled" });
    revalidatePath("/account/security");
    return { ok: "Two-step verification is off." };
  });
}

export async function changePasswordAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const u = await requireUser();
    assertWritable(u);
    const row = await system.one<{ password_hash: string | null }>(`SELECT password_hash FROM users WHERE id = $1`, [u.userId]);
    if (!(await verifyPassword(row.password_hash, String(f.get("current") ?? "")))) throw new UserError("Current password is incorrect.");
    if (f.get("password") !== f.get("confirm")) throw new UserError("New passwords don't match.");
    const h = await hashPassword(String(f.get("password")));
    await system.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [u.userId, h]);
    await system.query(`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, [u.userId, u.sessionId]);
    await audit(system, { salonId: null, actorUserId: u.userId, action: "auth.password_changed" });
    return { ok: "Password changed. Other devices have been signed out." };
  });
}
