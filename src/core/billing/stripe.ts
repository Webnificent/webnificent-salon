import Stripe from "stripe";

let client: Stripe | null | undefined;

/** Returns a Stripe client, or null when running in stub/test mode (no key configured). */
export function stripe(): Stripe | null {
  if (client !== undefined) return client;
  const key = process.env.STRIPE_SECRET_KEY;
  client = key ? new Stripe(key) : null;
  return client;
}

export const paymentsMode = () => (stripe() ? "stripe" : "stub");
