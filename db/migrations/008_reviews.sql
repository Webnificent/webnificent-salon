-- Verified client reviews. A review can only be left through a client's own booking link after the
-- appointment is completed, one per appointment, so every review comes from a real visit.
CREATE TABLE reviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  customer_id    uuid REFERENCES customers(id) ON DELETE SET NULL,
  staff_id       uuid REFERENCES staff(id) ON DELETE SET NULL,
  rating         int  NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment        text CHECK (comment IS NULL OR length(comment) <= 1500),
  author_name    text NOT NULL,                 -- shown publicly as first name + initial
  reply          text CHECK (reply IS NULL OR length(reply) <= 1000),
  replied_at     timestamptz,
  hidden         boolean NOT NULL DEFAULT false, -- salon can hide abusive reviews from its page; the rating still counts
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reviews_salon_idx ON reviews(salon_id, created_at DESC);
ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON reviews USING (salon_id = app_salon_id()) WITH CHECK (salon_id = app_salon_id());
GRANT SELECT, INSERT, UPDATE ON reviews TO wn_app;

ALTER TABLE salons ADD COLUMN review_requests boolean NOT NULL DEFAULT true;
GRANT UPDATE (review_requests) ON salons TO wn_app;
