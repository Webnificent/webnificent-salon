import { redirect } from "next/navigation";
import { cache } from "react";
import { type Db, system, withTenant, withUser } from "@/core/db";
import { getSession, requireUser, setActiveSalon, type SessionUser, assertWritable } from "@/core/auth/session";
import { type Feature, resolveFeatures, subscriptionUsable } from "@/core/features";
import { assertCan, can, type Permission, type Role } from "@/core/rbac";
import { ForbiddenError, UserError } from "@/core/errors";

export type Salon = {
  id: string; name: string; slug: string; email: string | null; phone: string | null; address: string | null;
  timezone: string; currency: string; vat_number: string | null; plan_code: string; subscription_status: string;
  trial_ends_at: Date | null; current_period_end: Date | null; brand_color: string; logo_url: string | null; tagline: string | null;
  booking_enabled: boolean; slot_interval_min: number; booking_lead_min: number; booking_window_days: number;
  cancel_notice_hours: number; cancellation_policy: string | null; allow_guest_booking: boolean;
  new_client_deposit_percent: number; no_show_fee_percent: number; email_reminders: boolean; sms_reminders: boolean;
  reminder_hours: number; payments_enabled: boolean; sms_credits: number; extra_locations: number;
  stripe_account_id: string | null; stripe_charges_enabled: boolean; stripe_payouts_enabled: boolean;
  stripe_details_submitted: boolean; stripe_requirements_due: string[]; stripe_connected_at: Date | null;
  listed: boolean; city: string | null; listing_about: string | null; review_requests: boolean;
  winback_enabled: boolean; winback_weeks: number; winback_offer_id: string | null; birthday_enabled: boolean; birthday_offer_id: string | null;
};

export type SalonCtx = {
  user: SessionUser;
  salon: Salon;
  role: Role;
  staffId: string | null;
  features: Set<Feature>;
  plan: { code: string; name: string; max_staff: number | null; max_locations: number; price_pence: number };
  usable: boolean;
  can: (p: Permission) => boolean;
  /** Runs fn inside an RLS-confined transaction for this salon. */
  db: <T>(fn: (db: Db) => Promise<T>) => Promise<T>;
};

export type Membership = { salon_id: string; role: Role; staff_id: string | null; name: string; slug: string };

export async function myMemberships(userId: string) {
  return withUser(userId, (db) =>
    db.query<Membership>(
      `SELECT m.salon_id, m.role, m.staff_id, s.name, s.slug FROM memberships m
         JOIN LATERAL (SELECT name, slug FROM salons WHERE id = m.salon_id) s ON true
        WHERE m.user_id = app_user_id() ORDER BY s.name`,
    ),
  );
}

async function loadCtx(user: SessionUser, salonId: string): Promise<SalonCtx | null> {
  return withTenant(salonId, user.userId, async (db) => {
    const m = await db.maybe<{ role: Role; staff_id: string | null }>(
      `SELECT role, staff_id FROM memberships WHERE salon_id = $1 AND user_id = $2`, [salonId, user.userId],
    );
    if (!m) return null;
    const salon = await db.one<Salon>(`SELECT * FROM salons WHERE id = $1`, [salonId]);
    const plan = await db.one<SalonCtx["plan"] & { features: string[] }>(
      `SELECT code, name, max_staff, max_locations, price_pence, features FROM plans WHERE code = $1`, [salon.plan_code],
    );
    const overrides = await db.query<{ feature: string; enabled: boolean }>(`SELECT feature, enabled FROM salon_feature_overrides`);
    const features = resolveFeatures(plan.features, overrides);
    return {
      user, salon, role: m.role, staffId: m.staff_id, features, plan,
      usable: subscriptionUsable(salon.subscription_status, salon.trial_ends_at, salon.current_period_end),
      can: (p) => can(m.role, p),
      db: (fn) => withTenant(salonId, user.userId, fn, { readOnly: user.readOnly }),
    };
  });
}

/** Resolve the signed-in user's current salon workspace. Redirects when there is none. */
export const requireSalon = cache(async (): Promise<SalonCtx> => {
  const user = await requireUser("/app");
  let salonId = user.activeSalonId;
  if (salonId) {
    const ctx = await loadCtx(user, salonId);
    if (ctx) return ctx;
  }
  const ms = await myMemberships(user.userId);
  if (ms.length === 0) redirect(user.isSuperAdmin ? "/admin" : "/signup/salon");
  salonId = ms[0].salon_id;
  await setActiveSalon(user.sessionId, salonId);
  const ctx = await loadCtx(user, salonId);
  if (!ctx) redirect("/login");
  return ctx;
});

export async function salonAction(permission?: Permission, feature?: Feature) {
  const ctx = await requireSalon();
  assertWritable(ctx.user);
  if (permission) assertCan(ctx.role, permission);
  if (feature && !ctx.features.has(feature)) throw new ForbiddenError("This feature isn't included in your plan.");
  if (!ctx.usable && permission !== "billing.manage") {
    throw new UserError("Your subscription is inactive. Please update billing to continue.", "subscription_inactive");
  }
  return ctx;
}

export async function switchSalon(salonId: string) {
  const s = await getSession();
  if (!s) throw new ForbiddenError();
  const ms = await myMemberships(s.userId);
  if (!ms.some((m) => m.salon_id === salonId)) throw new ForbiddenError();
  await setActiveSalon(s.sessionId, salonId);
}

export async function salonPlanStaffCount(salonId: string) {
  return (await system.one<{ n: number }>(`SELECT count(*)::int AS n FROM staff WHERE salon_id = $1 AND active`, [salonId])).n;
}
