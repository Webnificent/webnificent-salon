"use server";

import { type ActionState, safe } from "@/core/action";
import { requireUser } from "@/core/auth/session";
import { sendEmailVerification } from "@/core/auth/verify";

export async function resendVerificationAction(): Promise<ActionState> {
  return safe(async () => {
    const u = await requireUser();
    await sendEmailVerification(u.userId);
    return { ok: "Email sent." };
  });
}
