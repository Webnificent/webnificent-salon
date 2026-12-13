import { redirect } from "next/navigation";
import { requireSalon } from "@/salon/context";
import { refreshConnectAccount } from "@/salon/connect";

/** Stripe sends the salon owner back here after sign-up. Pull the latest account state, then show it. */
export async function GET() {
  const ctx = await requireSalon();
  await refreshConnectAccount(ctx.salon.id).catch((e) => console.error("connect refresh", e));
  redirect("/app/settings?payments=back#payments");
}
