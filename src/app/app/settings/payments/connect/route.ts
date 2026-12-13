import { redirect } from "next/navigation";
import { requireSalon } from "@/salon/context";
import { assertWritable } from "@/core/auth/session";
import { can } from "@/core/rbac";
import { startConnectOnboarding } from "@/salon/connect";

/**
 * Sends the salon owner to Stripe's hosted sign-up. Stripe also links back here ("refresh_url")
 * when a sign-up link has expired, so this always makes a fresh one.
 */
export async function GET() {
  const ctx = await requireSalon();
  if (ctx.user.readOnly || !can(ctx.role, "billing.manage")) redirect("/app/settings?payments=owner-only#payments");
  assertWritable(ctx.user);
  redirect(await startConnectOnboarding(ctx.salon.id));
}
