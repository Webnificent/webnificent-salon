"use server";
import { assertWritable } from "@/core/auth/session";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionState, int, safe, str } from "@/core/action";
import { buySmsCredits, cancelSubscription, changePlan } from "@/core/billing/subscriptions";
import { UserError } from "@/core/errors";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";

export async function changePlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  let url: string | null = null;
  const r = await safe(async () => {
    const ctx = await requireSalon();
    assertWritable(ctx.user);
    assertCan(ctx.role, "billing.manage");
    url = await changePlan(ctx.salon.id, str(f, "plan"), ctx.user.userId);
    revalidatePath("/app", "layout");
    return { ok: "Your plan has been updated." };
  });
  if (url) redirect(url);
  return r;
}

export async function cancelAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await requireSalon();
    assertWritable(ctx.user);
    assertCan(ctx.role, "billing.manage");
    if (str(f, "confirm").toUpperCase() !== "CANCEL") throw new UserError("Type CANCEL to confirm.");
    await cancelSubscription(ctx.salon.id, ctx.user.userId);
    revalidatePath("/app", "layout");
    return { ok: "Subscription cancelled. You keep access until the end of the current period." };
  });
}

export async function smsAction(_: ActionState, f: FormData): Promise<ActionState> {
  let url: string | null = null;
  const r = await safe(async () => {
    const ctx = await requireSalon();
    assertWritable(ctx.user);
    assertCan(ctx.role, "billing.manage");
    url = await buySmsCredits(ctx.salon.id, int(f, "bundle"), ctx.user.userId);
    revalidatePath("/app/billing");
    return { ok: "SMS credits added." };
  });
  if (url) redirect(url);
  return r;
}
