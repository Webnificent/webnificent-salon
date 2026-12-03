-- Let a signed-in user see the salons they belong to (for the salon switcher) without
-- opening any other tenant data.
DROP POLICY salons_tenant ON salons;
CREATE POLICY salons_tenant ON salons
  USING (id = app_salon_id() OR id IN (SELECT salon_id FROM memberships WHERE user_id = app_user_id()))
  WITH CHECK (id = app_salon_id());
