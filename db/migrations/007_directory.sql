-- Public salon directory ("Find a salon" marketplace). Salons opt in; only listed salons with online
-- booking switched on appear. Bookings from the directory are commission-free like any other.
ALTER TABLE salons
  ADD COLUMN listed        boolean NOT NULL DEFAULT false,
  ADD COLUMN city          text CHECK (city IS NULL OR length(city) <= 60),
  ADD COLUMN listing_about text CHECK (listing_about IS NULL OR length(listing_about) <= 600);
CREATE INDEX salons_listed_city_idx ON salons(lower(city)) WHERE listed;
GRANT UPDATE (listed, city, listing_about) ON salons TO wn_app;

-- where a booking came from, so salons can see how many new clients the directory brought them
ALTER TABLE appointments ADD COLUMN referrer text CHECK (referrer IS NULL OR referrer IN ('directory'));
