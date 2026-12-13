"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, bool, safe, str } from "@/core/action";
import { salonAction } from "@/salon/context";
import { replyToReview, setReviewHidden } from "@/salon/reviews";

export async function replyAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    await ctx.db((db) => replyToReview(db, str(f, "id"), str(f, "reply")));
    revalidatePath("/app/reviews");
    return { ok: str(f, "reply") ? "Reply posted." : "Reply removed." };
  });
}

export async function hideAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    await ctx.db((db) => setReviewHidden(db, str(f, "id"), bool(f, "hidden")));
    revalidatePath("/app/reviews");
    return { ok: bool(f, "hidden") ? "Hidden from your booking page." : "Shown on your booking page." };
  });
}

export async function reviewSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("settings.manage");
    await ctx.db((db) => db.query(`UPDATE salons SET review_requests = $1 WHERE id = app_salon_id()`, [bool(f, "review_requests")]));
    revalidatePath("/app/reviews");
    return { ok: "Saved." };
  });
}
