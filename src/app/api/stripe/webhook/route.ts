import type Stripe from "stripe";
import { stripe } from "@/core/billing/stripe";
import { handleBillingEvent } from "@/core/billing/subscriptions";
import { completeOnlinePayment, failOnlinePayment } from "@/salon/payments";
import { disconnectAccount, syncConnectAccount } from "@/salon/connect";

/**
 * Stripe webhook. Configure two endpoints in Stripe pointing here: one for the platform account and
 * one for Connect (connected salon accounts). Signatures are verified with STRIPE_WEBHOOK_SECRET
 * (and STRIPE_CONNECT_WEBHOOK_SECRET for the Connect endpoint).
 */
export async function POST(req: Request) {
  const s = stripe();
  if (!s) return new Response("Stripe not configured", { status: 404 });
  const body = await req.text();
  const sig = req.headers.get("stripe-signature") ?? "";
  let event: Stripe.Event | null = null;
  for (const secret of [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(Boolean) as string[]) {
    try { event = s.webhooks.constructEvent(body, sig, secret); break; } catch { /* try next */ }
  }
  if (!event) return new Response("Bad signature", { status: 400 });

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const cs = event.data.object as Stripe.Checkout.Session;
      const paymentId = cs.metadata?.payment_id;
      if (paymentId && cs.payment_status === "paid") await completeOnlinePayment(paymentId, (cs.payment_intent as string) ?? null);
    }
    if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      const cs = event.data.object as Stripe.Checkout.Session;
      if (cs.metadata?.payment_id) await failOnlinePayment(cs.metadata.payment_id);
    }
    if (event.type === "account.updated") await syncConnectAccount(event.data.object as Stripe.Account);
    if (event.type === "account.application.deauthorized" && event.account) await disconnectAccount(event.account);
    if (!event.account) await handleBillingEvent(event); // platform events only, not a salon's own Stripe account
  } catch (e) {
    console.error("stripe webhook", event.type, e);
    return new Response("Handler error", { status: 500 }); // Stripe retries
  }
  return Response.json({ received: true });
}
