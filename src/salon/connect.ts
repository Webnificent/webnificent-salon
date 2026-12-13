import type Stripe from "stripe";
import { system } from "@/core/db";
import { UserError } from "@/core/errors";
import { stripe } from "@/core/billing/stripe";
import { randomToken } from "@/core/crypto";
import { appUrl } from "./notifications";

/**
 * Self-serve card payments for salons (Stripe Connect).
 *
 * Each salon links its own Stripe account through Stripe's hosted sign-up. Accounts are created with
 * the "full dashboard, account pays its own fees" controller settings (what Stripe used to call a
 * Standard account): the salon gets the normal Stripe dashboard, Stripe's own card fees come out of
 * the salon's balance, and Webnificent takes nothing. Client payments are direct charges on the
 * salon's account (see startOnlinePayment), so money never passes through the platform.
 *
 * Without STRIPE_SECRET_KEY everything runs in test mode: "Set up card payments" opens a pretend
 * Stripe sign-up page inside the app, so salons and demos can try the whole flow.
 */

const TEST_PREFIX = "acct_test_";
export const isTestAccount = (id: string | null) => !!id && id.startsWith(TEST_PREFIX);

export type ConnectState = "not_started" | "in_progress" | "action_needed" | "ready";

export type ConnectFields = {
  stripe_account_id: string | null; stripe_charges_enabled: boolean; stripe_payouts_enabled: boolean;
  stripe_details_submitted: boolean; stripe_requirements_due: string[];
};

export function connectState(s: ConnectFields): ConnectState {
  if (!s.stripe_account_id) return "not_started";
  if (stripe() && isTestAccount(s.stripe_account_id)) return "not_started"; // test-mode setup doesn't count once live
  if (s.stripe_charges_enabled && s.stripe_payouts_enabled && s.stripe_requirements_due.length === 0) return "ready";
  if (s.stripe_charges_enabled) return "action_needed"; // can take cards, but Stripe wants more details soon
  return s.stripe_details_submitted ? "action_needed" : "in_progress";
}

/** True when online card payments for this salon may be taken right now. */
export function canTakeCards(s: Pick<ConnectFields, "stripe_account_id" | "stripe_charges_enabled">) {
  if (!stripe()) return true; // test mode: the built-in test checkout stands in for Stripe
  return !!s.stripe_account_id && !isTestAccount(s.stripe_account_id) && s.stripe_charges_enabled;
}

/**
 * Begin (or continue) Stripe sign-up for a salon. Returns the URL to send the salon owner to.
 * Called only for salon owners with the billing.manage permission.
 */
export async function startConnectOnboarding(salonId: string): Promise<string> {
  const salon = await system.one<{ id: string; name: string; slug: string; email: string | null; stripe_account_id: string | null }>(
    `SELECT id, name, slug, email, stripe_account_id FROM salons WHERE id = $1`, [salonId]);
  const s = stripe();
  if (!s) return `/app/settings/payments/test-connect`;

  let accountId = salon.stripe_account_id;
  if (!accountId || isTestAccount(accountId)) {
    const account = await s.accounts.create({
      country: "GB",
      email: salon.email ?? undefined,
      business_profile: { name: salon.name, url: `${appUrl()}/${salon.slug}`, mcc: "7230" /* barber & beauty shops */ },
      controller: {
        stripe_dashboard: { type: "full" },
        fees: { payer: "account" },
        losses: { payments: "stripe" },
        requirement_collection: "stripe",
      },
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      metadata: { salon_id: salon.id },
    }, { idempotencyKey: `connect-create-${salon.id}-${salon.stripe_account_id ?? "new"}` });
    accountId = account.id;
    await system.query(
      `UPDATE salons SET stripe_account_id = $2, stripe_charges_enabled = false, stripe_payouts_enabled = false,
              stripe_details_submitted = false, stripe_requirements_due = '{}' WHERE id = $1`, [salon.id, accountId]);
  }
  const link = await s.accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    collection_options: { fields: "eventually_due" },
    refresh_url: `${appUrl()}/app/settings/payments/connect`,
    return_url: `${appUrl()}/app/settings/payments/return`,
  });
  return link.url;
}

/** Copy a Stripe account's state onto the salon that owns it. Safe to call repeatedly. */
export async function syncConnectAccount(account: Stripe.Account) {
  const due = [...(account.requirements?.currently_due ?? []), ...(account.requirements?.past_due ?? [])];
  const charges = !!account.charges_enabled;
  await system.query(
    `UPDATE salons SET stripe_charges_enabled = $2, stripe_payouts_enabled = $3, stripe_details_submitted = $4,
            stripe_requirements_due = $5,
            stripe_connected_at = CASE WHEN $2 AND stripe_connected_at IS NULL THEN now() ELSE stripe_connected_at END,
            -- first time the account can take cards, switch online deposits on for the salon
            payments_enabled = CASE WHEN $2 AND stripe_connected_at IS NULL THEN true ELSE payments_enabled END
      WHERE stripe_account_id = $1`,
    [account.id, charges, !!account.payouts_enabled, !!account.details_submitted, [...new Set(due)]],
  );
}

/** Re-read the salon's account from Stripe (used when the owner returns from Stripe sign-up). */
export async function refreshConnectAccount(salonId: string) {
  const s = stripe();
  const row = await system.one<{ stripe_account_id: string | null }>(`SELECT stripe_account_id FROM salons WHERE id = $1`, [salonId]);
  if (!s || !row.stripe_account_id || isTestAccount(row.stripe_account_id)) return;
  await syncConnectAccount(await s.accounts.retrieve(row.stripe_account_id));
}

/** The salon disconnected Webnificent from their Stripe account (or we were removed). */
export async function disconnectAccount(accountId: string) {
  await system.query(
    `UPDATE salons SET stripe_account_id = NULL, stripe_charges_enabled = false, stripe_payouts_enabled = false,
            stripe_details_submitted = false, stripe_requirements_due = '{}', payments_enabled = false
      WHERE stripe_account_id = $1`, [accountId]);
}

/** Test mode only: pretend the salon finished Stripe sign-up. */
export async function completeTestConnect(salonId: string) {
  if (stripe()) throw new UserError("Test sign-up is switched off once live Stripe keys are in place.");
  await system.query(
    `UPDATE salons SET stripe_account_id = $2, stripe_charges_enabled = true, stripe_payouts_enabled = true,
            stripe_details_submitted = true, stripe_requirements_due = '{}',
            stripe_connected_at = COALESCE(stripe_connected_at, now()), payments_enabled = true
      WHERE id = $1`, [salonId, `${TEST_PREFIX}${randomToken(8).replace(/[^a-zA-Z0-9]/g, "").slice(0, 12)}`]);
}

/** Test mode only: undo the pretend sign-up. */
export async function resetTestConnect(salonId: string) {
  if (stripe()) throw new UserError("Not available with live Stripe keys.");
  await system.query(
    `UPDATE salons SET stripe_account_id = NULL, stripe_charges_enabled = false, stripe_payouts_enabled = false,
            stripe_details_submitted = false, stripe_requirements_due = '{}', stripe_connected_at = NULL
      WHERE id = $1 AND (stripe_account_id IS NULL OR stripe_account_id LIKE 'acct\\_test\\_%')`, [salonId]);
}

/** Friendly wording for Stripe's requirement codes, for the settings page. */
export function describeRequirement(code: string) {
  if (code.startsWith("external_account")) return "Bank account for payouts";
  if (code.includes("verification.document")) return "Photo ID";
  if (code.includes("verification.additional_document")) return "Proof of address";
  if (code.includes("dob")) return "Date of birth";
  if (code.includes("address")) return "Address";
  if (code.includes("tos_acceptance")) return "Accept Stripe's terms";
  if (code.includes("phone")) return "Phone number";
  if (code.includes("business_profile")) return "Business details";
  if (code.includes("representative") || code.includes("owners") || code.includes("directors") || code.includes("individual")) return "Owner details";
  return "Business details";
}
