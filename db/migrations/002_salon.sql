-- Salon domain schema (Phase 1). Every table carries salon_id and is protected by RLS.

CREATE TABLE locations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id   uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  name       text NOT NULL,
  address    text,
  phone      text,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id)
);

CREATE TABLE opening_hours (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL,
  location_id uuid NOT NULL,
  weekday     int NOT NULL CHECK (weekday BETWEEN 1 AND 7),  -- ISO: 1 = Monday
  opens       time NOT NULL,
  closes      time NOT NULL CHECK (closes > opens),
  FOREIGN KEY (salon_id, location_id) REFERENCES locations(salon_id, id) ON DELETE CASCADE
);

CREATE TABLE staff (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id      uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  location_id   uuid,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  display_name  text NOT NULL,
  email         citext,
  phone         text,
  title         text,
  bio           text,
  color         text NOT NULL DEFAULT '#7c3aed' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  employment    text NOT NULL DEFAULT 'employed' CHECK (employment IN ('employed','self_employed','chair_rental')),
  bookable      boolean NOT NULL DEFAULT true,
  active        boolean NOT NULL DEFAULT true,
  sort          int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  FOREIGN KEY (salon_id, location_id) REFERENCES locations(salon_id, id)
);
ALTER TABLE memberships ADD COLUMN staff_id uuid;
ALTER TABLE memberships ADD FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id) ON DELETE SET NULL (staff_id);

CREATE TABLE staff_hours (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id  uuid NOT NULL,
  staff_id  uuid NOT NULL,
  weekday   int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  starts    time NOT NULL,
  ends      time NOT NULL CHECK (ends > starts),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id) ON DELETE CASCADE
);

CREATE TABLE staff_time_off (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id   uuid NOT NULL,
  staff_id   uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('holiday','sick','break','blocked','training')),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL CHECK (ends_at > starts_at),
  reason     text,
  status     text NOT NULL DEFAULT 'approved' CHECK (status IN ('requested','approved','declined')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id) ON DELETE CASCADE
);
CREATE INDEX staff_time_off_idx ON staff_time_off(salon_id, staff_id, starts_at);

CREATE TABLE service_categories (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id  uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  name      text NOT NULL,
  sort      int NOT NULL DEFAULT 0,
  UNIQUE (salon_id, id)
);

CREATE TABLE services (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  category_id     uuid,
  name            text NOT NULL,
  description     text,
  -- timing: staff busy for active_min, then free during processing_min (e.g. colour developing),
  -- then busy again for finish_min. buffer_min is cleanup time after.
  active_min      int NOT NULL CHECK (active_min > 0 AND active_min <= 600),
  processing_min  int NOT NULL DEFAULT 0 CHECK (processing_min >= 0 AND processing_min <= 600),
  finish_min      int NOT NULL DEFAULT 0 CHECK (finish_min >= 0 AND finish_min <= 600),
  buffer_min      int NOT NULL DEFAULT 0 CHECK (buffer_min >= 0 AND buffer_min <= 120),
  price_pence     int NOT NULL CHECK (price_pence >= 0),
  price_from      boolean NOT NULL DEFAULT false,
  vat_rate_bp     int NOT NULL DEFAULT 2000 CHECK (vat_rate_bp BETWEEN 0 AND 10000), -- basis points
  deposit_type    text NOT NULL DEFAULT 'none' CHECK (deposit_type IN ('none','fixed','percent','full')),
  deposit_value   int NOT NULL DEFAULT 0 CHECK (deposit_value >= 0),
  online_bookable boolean NOT NULL DEFAULT true,
  new_clients_only boolean NOT NULL DEFAULT false,
  patch_test_required boolean NOT NULL DEFAULT false,
  color           text CHECK (color IS NULL OR color ~ '^#[0-9a-fA-F]{6}$'),
  active          boolean NOT NULL DEFAULT true,
  sort            int NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  FOREIGN KEY (salon_id, category_id) REFERENCES service_categories(salon_id, id) ON DELETE SET NULL (category_id)
);

CREATE TABLE staff_services (
  salon_id     uuid NOT NULL,
  staff_id     uuid NOT NULL,
  service_id   uuid NOT NULL,
  price_pence  int CHECK (price_pence IS NULL OR price_pence >= 0),     -- override
  active_min   int CHECK (active_min IS NULL OR active_min > 0),       -- override
  PRIMARY KEY (staff_id, service_id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id) ON DELETE CASCADE,
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id) ON DELETE CASCADE
);

CREATE TABLE customers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users(id) ON DELETE SET NULL,  -- linked portal account
  first_name      text NOT NULL,
  last_name       text NOT NULL DEFAULT '',
  email           citext,
  phone           text,
  birthday        date,
  gender          text,
  notes           text,
  allergies       text,
  tags            text[] NOT NULL DEFAULT '{}',
  preferred_staff_id uuid,
  accepts_email_marketing boolean NOT NULL DEFAULT false,
  accepts_sms_marketing   boolean NOT NULL DEFAULT false,
  accepts_reminders       boolean NOT NULL DEFAULT true,
  consent_recorded_at     timestamptz,
  source          text NOT NULL DEFAULT 'salon' CHECK (source IN ('salon','online','import','walk_in')),
  blocked         boolean NOT NULL DEFAULT false,
  anonymised_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  FOREIGN KEY (salon_id, preferred_staff_id) REFERENCES staff(salon_id, id) ON DELETE SET NULL (preferred_staff_id)
);
CREATE UNIQUE INDEX customers_email_uniq ON customers(salon_id, email) WHERE email IS NOT NULL AND anonymised_at IS NULL;
CREATE INDEX customers_name_idx ON customers(salon_id, lower(first_name || ' ' || last_name));
CREATE INDEX customers_user_idx ON customers(user_id);
CREATE TRIGGER customers_touch BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE appointments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id      uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  location_id   uuid,
  customer_id   uuid,
  ref           text NOT NULL,       -- short human reference
  status        text NOT NULL DEFAULT 'booked'
                CHECK (status IN ('pending_payment','booked','confirmed','arrived','in_progress','completed','cancelled','no_show')),
  source        text NOT NULL DEFAULT 'salon' CHECK (source IN ('salon','online','walk_in','recurring')),
  starts_at     timestamptz NOT NULL,
  ends_at       timestamptz NOT NULL CHECK (ends_at > starts_at),
  notes         text,           -- internal
  customer_notes text,          -- entered by client when booking
  total_pence   int NOT NULL DEFAULT 0,
  discount_pence int NOT NULL DEFAULT 0 CHECK (discount_pence >= 0),
  deposit_pence int NOT NULL DEFAULT 0,
  hold_expires_at timestamptz,  -- for pending_payment
  recurrence_id uuid,
  cancelled_at  timestamptz,
  cancel_reason text,
  cancelled_by  text CHECK (cancelled_by IS NULL OR cancelled_by IN ('salon','customer','system')),
  manage_token  text NOT NULL DEFAULT encode(gen_random_bytes(18),'hex'),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, ref),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, location_id) REFERENCES locations(salon_id, id)
);
CREATE INDEX appointments_time_idx ON appointments(salon_id, starts_at);
CREATE INDEX appointments_customer_idx ON appointments(salon_id, customer_id, starts_at DESC);
CREATE UNIQUE INDEX appointments_manage_token ON appointments(manage_token);
CREATE TRIGGER appointments_touch BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE appointment_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL,
  appointment_id uuid NOT NULL,
  service_id     uuid,
  staff_id       uuid NOT NULL,
  service_name   text NOT NULL,     -- snapshot
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL CHECK (ends_at > starts_at),
  active_min     int NOT NULL,
  processing_min int NOT NULL DEFAULT 0,
  finish_min     int NOT NULL DEFAULT 0,
  buffer_min     int NOT NULL DEFAULT 0,
  price_pence    int NOT NULL CHECK (price_pence >= 0),
  vat_rate_bp    int NOT NULL DEFAULT 2000,
  sort           int NOT NULL DEFAULT 0,
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id) ON DELETE CASCADE,
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id) ON DELETE SET NULL (service_id),
  UNIQUE (salon_id, id)
);
CREATE INDEX appointment_items_staff_idx ON appointment_items(salon_id, staff_id, starts_at);

-- Double-booking prevention enforced by the database: a staff member's busy ranges can never overlap.
-- Processing time (e.g. colour developing) is not a busy range, so another client can be seen then.
CREATE TABLE staff_busy (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL,
  staff_id    uuid NOT NULL,
  item_id     uuid NOT NULL,
  during      tstzrange NOT NULL,
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, item_id) REFERENCES appointment_items(salon_id, id) ON DELETE CASCADE,
  EXCLUDE USING gist (staff_id WITH =, during WITH &&)
);

CREATE TABLE appointment_events (
  id             bigserial PRIMARY KEY,
  salon_id       uuid NOT NULL,
  appointment_id uuid NOT NULL,
  actor_user_id  uuid,
  actor_label    text,
  action         text NOT NULL,
  data           jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id) ON DELETE CASCADE
);
CREATE INDEX appointment_events_idx ON appointment_events(salon_id, appointment_id, created_at);

CREATE TABLE waitlist (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id     uuid NOT NULL,
  customer_id  uuid NOT NULL,
  service_id   uuid,
  staff_id     uuid,
  earliest     date NOT NULL,
  latest       date NOT NULL CHECK (latest >= earliest),
  notes        text,
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','offered','booked','removed')),
  notified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id) ON DELETE CASCADE,
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id) ON DELETE SET NULL (service_id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id) ON DELETE SET NULL (staff_id)
);

CREATE TABLE payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL,
  appointment_id uuid,
  customer_id    uuid,
  kind           text NOT NULL CHECK (kind IN ('deposit','payment','refund','no_show_fee','cancellation_fee')),
  method         text NOT NULL CHECK (method IN ('card_online','card_terminal','cash','bank_transfer','other')),
  amount_pence   int NOT NULL CHECK (amount_pence > 0),
  tip_pence      int NOT NULL DEFAULT 0 CHECK (tip_pence >= 0),
  status         text NOT NULL DEFAULT 'succeeded' CHECK (status IN ('pending','succeeded','failed','cancelled')),
  provider       text,
  provider_ref   text,
  refund_of      uuid,
  note           text,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id) ON DELETE SET NULL (appointment_id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id) ON DELETE SET NULL (customer_id),
  FOREIGN KEY (salon_id, refund_of) REFERENCES payments(salon_id, id)
);
CREATE INDEX payments_appt_idx ON payments(salon_id, appointment_id);
CREATE INDEX payments_time_idx ON payments(salon_id, created_at);
CREATE UNIQUE INDEX payments_provider_ref ON payments(provider, provider_ref) WHERE provider_ref IS NOT NULL;

CREATE TABLE notification_templates (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id  uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  key       text NOT NULL,
  channel   text NOT NULL CHECK (channel IN ('email','sms')),
  subject   text,
  body      text NOT NULL,
  enabled   boolean NOT NULL DEFAULT true,
  UNIQUE (salon_id, key, channel)
);

CREATE TABLE notifications (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  customer_id    uuid,
  appointment_id uuid,
  key            text NOT NULL,
  channel        text NOT NULL CHECK (channel IN ('email','sms')),
  to_address     text NOT NULL,
  subject        text,
  body           text NOT NULL,
  scheduled_for  timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed','cancelled','skipped')),
  attempts       int NOT NULL DEFAULT 0,
  sent_at        timestamptz,
  error          text,
  provider_ref   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id) ON DELETE CASCADE,
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id) ON DELETE SET NULL (customer_id)
);
CREATE INDEX notifications_due_idx ON notifications(scheduled_for) WHERE status = 'queued';
CREATE INDEX notifications_salon_idx ON notifications(salon_id, created_at DESC);

-- ---------------------------------------------------------------- RLS on every tenant table
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['locations','opening_hours','staff','staff_hours','staff_time_off','service_categories',
    'services','staff_services','customers','appointments','appointment_items','staff_busy','appointment_events',
    'waitlist','payments','notification_templates','notifications']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (salon_id = app_salon_id()) WITH CHECK (salon_id = app_salon_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO wn_app', t);
  END LOOP;
END $$;
GRANT USAGE ON SEQUENCE appointment_events_id_seq TO wn_app;
