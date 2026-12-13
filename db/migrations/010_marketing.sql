-- Marketing: offer codes for online booking, one-off campaigns to a chosen group of clients, and
-- automatic "we miss you" and birthday messages. Marketing only ever goes to clients who opted in.
CREATE TABLE offers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  code            citext NOT NULL CHECK (code ~ '^[A-Za-z0-9_-]{3,24}$'),
  description     text CHECK (description IS NULL OR length(description) <= 200),
  kind            text NOT NULL CHECK (kind IN ('percent','fixed')),
  value           int  NOT NULL CHECK (value > 0),            -- percent (1-100) or pence
  min_spend_pence int  NOT NULL DEFAULT 0 CHECK (min_spend_pence >= 0),
  starts_on       date,
  ends_on         date,
  max_uses        int  CHECK (max_uses IS NULL OR max_uses > 0),
  uses            int  NOT NULL DEFAULT 0,
  new_clients_only boolean NOT NULL DEFAULT false,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, code),
  UNIQUE (salon_id, id),
  CHECK (kind <> 'percent' OR value <= 100)
);
ALTER TABLE appointments ADD COLUMN offer_id uuid REFERENCES offers(id) ON DELETE SET NULL;

CREATE TABLE campaigns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  channel     text NOT NULL CHECK (channel IN ('email','sms')),
  audience    text NOT NULL CHECK (audience IN ('all','lapsed','recent','never_booked_online')),
  lapsed_weeks int,
  subject     text CHECK (subject IS NULL OR length(subject) <= 150),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  offer_id    uuid REFERENCES offers(id) ON DELETE SET NULL,
  recipients  int NOT NULL DEFAULT 0,
  sent_at     timestamptz,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE notifications ADD COLUMN campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['offers','campaigns'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (salon_id = app_salon_id()) WITH CHECK (salon_id = app_salon_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO wn_app', t);
  END LOOP;
END $$;

-- automatic messages
ALTER TABLE salons
  ADD COLUMN winback_enabled   boolean NOT NULL DEFAULT false,
  ADD COLUMN winback_weeks     int NOT NULL DEFAULT 8 CHECK (winback_weeks BETWEEN 3 AND 52),
  ADD COLUMN winback_offer_id  uuid,
  ADD COLUMN birthday_enabled  boolean NOT NULL DEFAULT false,
  ADD COLUMN birthday_offer_id uuid;
GRANT UPDATE (winback_enabled, winback_weeks, winback_offer_id, birthday_enabled, birthday_offer_id) ON salons TO wn_app;
