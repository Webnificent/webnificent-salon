-- View-only sessions (public demo): the app refuses every change, and tenant transactions run READ ONLY.
ALTER TABLE sessions ADD COLUMN read_only boolean NOT NULL DEFAULT false;
