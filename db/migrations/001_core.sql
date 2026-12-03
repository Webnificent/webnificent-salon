-- Webnificent core SaaS schema: identity, tenants (salons), plans, audit.
-- Tenant isolation model:
--   * The application runtime connects as role wn_app, which is NOT the table owner
--     and has no BYPASSRLS. Every tenant-owned table has row-level security keyed on
--     salon_id = app_salon_id(), which is set per transaction via set_config.
--   * Platform/system operations (auth, super admin, background worker, migrations)
--     use the owner role, which bypasses RLS. That code lives in src/core and is
--     never reachable from tenant-scoped request handlers without explicit checks.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION app_salon_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.salon_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- ---------------------------------------------------------------- identity
CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email            citext NOT NULL UNIQUE,
  name             text NOT NULL,
  phone            text,
  password_hash    text,
  is_super_admin   boolean NOT NULL DEFAULT false,
  mfa_secret       text,
  mfa_enabled      boolean NOT NULL DEFAULT false,
  email_verified_at timestamptz,
  failed_logins    int NOT NULL DEFAULT 0,
  locked_until     timestamptz,
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE sessions (
  id              text PRIMARY KEY,               -- sha256 of the cookie token
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_salon_id uuid,
  mfa_pending     boolean NOT NULL DEFAULT false,
  user_agent      text,
  ip              text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE auth_tokens (
  id          text PRIMARY KEY,                   -- sha256 of token
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('password_reset','email_verify','invite')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- plans
CREATE TABLE plans (
  code          text PRIMARY KEY,
  name          text NOT NULL,
  price_pence   int NOT NULL,
  max_staff     int,               -- null = unlimited
  max_locations int NOT NULL DEFAULT 1,
  features      text[] NOT NULL DEFAULT '{}',
  sort          int NOT NULL DEFAULT 0,
  stripe_price_id text,
  public        boolean NOT NULL DEFAULT true
);

-- ---------------------------------------------------------------- tenants
CREATE TABLE salons (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 text NOT NULL,
  slug                 citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  email                citext,
  phone                text,
  address              text,
  timezone             text NOT NULL DEFAULT 'Europe/London',
  currency             text NOT NULL DEFAULT 'GBP',
  vat_number           text,
  -- subscription
  plan_code            text NOT NULL REFERENCES plans(code),
  subscription_status  text NOT NULL DEFAULT 'trialing'
                       CHECK (subscription_status IN ('trialing','active','past_due','cancelled','suspended')),
  trial_ends_at        timestamptz,
  current_period_end   timestamptz,
  stripe_customer_id   text,
  stripe_subscription_id text,
  extra_locations      int NOT NULL DEFAULT 0,
  sms_credits          int NOT NULL DEFAULT 0,
  -- branding
  brand_color          text NOT NULL DEFAULT '#7c3aed' CHECK (brand_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_url             text,
  tagline              text,
  -- booking rules
  booking_enabled      boolean NOT NULL DEFAULT true,
  slot_interval_min    int NOT NULL DEFAULT 15 CHECK (slot_interval_min IN (5,10,15,20,30,60)),
  booking_lead_min     int NOT NULL DEFAULT 60 CHECK (booking_lead_min >= 0),
  booking_window_days  int NOT NULL DEFAULT 60 CHECK (booking_window_days BETWEEN 1 AND 365),
  cancel_notice_hours  int NOT NULL DEFAULT 24 CHECK (cancel_notice_hours >= 0),
  cancellation_policy  text,
  allow_guest_booking  boolean NOT NULL DEFAULT true,
  new_client_deposit_percent int NOT NULL DEFAULT 0 CHECK (new_client_deposit_percent BETWEEN 0 AND 100),
  no_show_fee_percent  int NOT NULL DEFAULT 0 CHECK (no_show_fee_percent BETWEEN 0 AND 100),
  -- notifications
  email_reminders      boolean NOT NULL DEFAULT true,
  sms_reminders        boolean NOT NULL DEFAULT false,
  reminder_hours       int NOT NULL DEFAULT 24 CHECK (reminder_hours BETWEEN 1 AND 168),
  -- payments
  stripe_account_id    text,             -- Stripe Connect account for taking client payments
  payments_enabled     boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER salons_touch BEFORE UPDATE ON salons FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- custom booking domains, e.g. book.sarahshair.co.uk -> salon
CREATE TABLE salon_domains (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  hostname    citext NOT NULL UNIQUE,
  verify_token text NOT NULL DEFAULT encode(gen_random_bytes(16),'hex'),
  verified_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- super-admin per-salon feature overrides (on top of the plan)
CREATE TABLE salon_feature_overrides (
  salon_id  uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  feature   text NOT NULL,
  enabled   boolean NOT NULL,
  PRIMARY KEY (salon_id, feature)
);

CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id   uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner','manager','reception','staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, user_id)
);

CREATE TABLE subscription_invoices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id      uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  plan_code     text NOT NULL,
  amount_pence  int NOT NULL,
  status        text NOT NULL CHECK (status IN ('paid','open','failed','void')),
  period_start  timestamptz NOT NULL,
  period_end    timestamptz NOT NULL,
  provider_ref  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  salon_id    uuid REFERENCES salons(id) ON DELETE CASCADE,
  actor_user_id uuid,
  action      text NOT NULL,
  entity      text,
  entity_id   text,
  data        jsonb,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_salon_idx ON audit_log(salon_id, created_at DESC);

-- ---------------------------------------------------------------- RLS for tenant-facing core tables
ALTER TABLE salons ENABLE ROW LEVEL SECURITY;
CREATE POLICY salons_tenant ON salons USING (id = app_salon_id()) WITH CHECK (id = app_salon_id());

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY memberships_tenant ON memberships
  USING (salon_id = app_salon_id() OR user_id = app_user_id())
  WITH CHECK (salon_id = app_salon_id());

ALTER TABLE salon_domains ENABLE ROW LEVEL SECURITY;
CREATE POLICY salon_domains_tenant ON salon_domains USING (salon_id = app_salon_id()) WITH CHECK (salon_id = app_salon_id());

ALTER TABLE salon_feature_overrides ENABLE ROW LEVEL SECURITY;
CREATE POLICY sfo_tenant ON salon_feature_overrides USING (salon_id = app_salon_id());

ALTER TABLE subscription_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY invoices_tenant ON subscription_invoices USING (salon_id = app_salon_id());

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_tenant ON audit_log USING (salon_id = app_salon_id()) WITH CHECK (salon_id = app_salon_id());

-- ---------------------------------------------------------------- grants for runtime role
GRANT USAGE ON SCHEMA public TO wn_app;
GRANT SELECT ON plans TO wn_app;
GRANT SELECT (id, name, email, phone) ON users TO wn_app;
GRANT SELECT ON salons TO wn_app;
-- Tenants may only change their own settings, never plan/billing/subscription columns.
GRANT UPDATE (name, email, phone, address, timezone, vat_number, brand_color, logo_url, tagline,
  booking_enabled, slot_interval_min, booking_lead_min, booking_window_days, cancel_notice_hours,
  cancellation_policy, allow_guest_booking, new_client_deposit_percent, no_show_fee_percent,
  email_reminders, sms_reminders, reminder_hours, payments_enabled) ON salons TO wn_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON memberships, salon_domains TO wn_app;
GRANT SELECT ON salon_feature_overrides, subscription_invoices TO wn_app;
GRANT SELECT, INSERT ON audit_log TO wn_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO wn_app;
