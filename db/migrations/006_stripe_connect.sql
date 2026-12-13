-- Self-serve Stripe Connect: each salon links its own Stripe account and card payments go
-- straight to it. Webnificent takes no commission. These columns mirror the account's state
-- (kept up to date by the account.updated webhook) and are only written by the platform.
ALTER TABLE salons
  ADD COLUMN stripe_charges_enabled   boolean NOT NULL DEFAULT false,
  ADD COLUMN stripe_payouts_enabled   boolean NOT NULL DEFAULT false,
  ADD COLUMN stripe_details_submitted boolean NOT NULL DEFAULT false,
  ADD COLUMN stripe_requirements_due  text[]  NOT NULL DEFAULT '{}',
  ADD COLUMN stripe_connected_at      timestamptz;
CREATE UNIQUE INDEX salons_stripe_account_idx ON salons(stripe_account_id) WHERE stripe_account_id IS NOT NULL;
