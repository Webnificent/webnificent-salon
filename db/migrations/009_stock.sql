-- Stock control: retail products sold to clients and professional (back-bar) products used in
-- services. Every change to a stock level is a movement, so levels can always be explained.
CREATE TABLE products (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id      uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  brand         text CHECK (brand IS NULL OR length(brand) <= 80),
  barcode       text CHECK (barcode IS NULL OR length(barcode) <= 40),
  kind          text NOT NULL DEFAULT 'retail' CHECK (kind IN ('retail','professional')),
  cost_pence    int  NOT NULL DEFAULT 0 CHECK (cost_pence >= 0),
  price_pence   int  NOT NULL DEFAULT 0 CHECK (price_pence >= 0),
  stock_qty     int  NOT NULL DEFAULT 0,
  reorder_level int  NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER products_touch BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE UNIQUE INDEX products_barcode_idx ON products(salon_id, barcode) WHERE barcode IS NOT NULL;

CREATE TABLE stock_movements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  product_id     uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  change         int  NOT NULL CHECK (change <> 0),
  reason         text NOT NULL CHECK (reason IN ('received','sold','used','adjustment','returned','damaged')),
  appointment_id uuid REFERENCES appointments(id) ON DELETE SET NULL,
  unit_price_pence int,                         -- for sales: the price charged
  note           text CHECK (note IS NULL OR length(note) <= 300),
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product_idx ON stock_movements(product_id, created_at DESC);
CREATE INDEX stock_movements_appt_idx ON stock_movements(appointment_id) WHERE appointment_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['products','stock_movements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (salon_id = app_salon_id()) WITH CHECK (salon_id = app_salon_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO wn_app', t);
  END LOOP;
END $$;
