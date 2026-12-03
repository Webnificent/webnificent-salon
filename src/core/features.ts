/**
 * Feature catalogue. Each module of the platform is gated by a feature key. Plans grant a set of
 * features (plans.features in the database, editable by super admins) and a super admin can
 * override any feature for an individual salon. Modules marked `phase` > 1 are reserved keys so
 * later phases plug in without changing the foundations.
 */
export const FEATURES = {
  diary: { label: "Appointment diary", phase: 1 },
  online_booking: { label: "Online booking page", phase: 1 },
  booking_widget: { label: "Website booking widget", phase: 1 },
  customers: { label: "Customer database", phase: 1 },
  staff: { label: "Staff management", phase: 1 },
  services: { label: "Service catalogue", phase: 1 },
  payments: { label: "Payments & checkout", phase: 1 },
  deposits: { label: "Online deposits", phase: 1 },
  email_notifications: { label: "Email confirmations & reminders", phase: 1 },
  sms_notifications: { label: "SMS reminders", phase: 1 },
  customer_portal: { label: "Customer portal", phase: 1 },
  reports_basic: { label: "Dashboard & core reports", phase: 1 },
  waitlist: { label: "Waitlist", phase: 1 },
  advanced_crm: { label: "Advanced CRM", phase: 2 },
  colour_formulas: { label: "Colour formulas & specialist tools", phase: 2 },
  stock: { label: "Stock management", phase: 2 },
  commission: { label: "Staff commission", phase: 2 },
  gift_cards: { label: "Gift cards", phase: 2 },
  memberships: { label: "Memberships & packages", phase: 2 },
  loyalty: { label: "Loyalty programme", phase: 2 },
  marketing: { label: "Marketing automation", phase: 2 },
  advanced_reports: { label: "Advanced reporting", phase: 2 },
  ai_assistant: { label: "AI salon assistant", phase: 3 },
  multi_location: { label: "Multiple locations", phase: 3 },
  integrations: { label: "Advanced integrations", phase: 3 },
  reviews: { label: "Reviews & reputation", phase: 3 },
  marketplace: { label: "Marketplace listing", phase: 3 },
  api_access: { label: "API & webhooks", phase: 3 },
  custom_domain: { label: "Custom booking domain", phase: 1 },
} as const;

export type Feature = keyof typeof FEATURES;

export function resolveFeatures(planFeatures: string[], overrides: { feature: string; enabled: boolean }[]): Set<Feature> {
  const set = new Set(planFeatures as Feature[]);
  for (const o of overrides) {
    if (!(o.feature in FEATURES)) continue;
    if (o.enabled) set.add(o.feature as Feature);
    else set.delete(o.feature as Feature);
  }
  return set;
}

/** Subscription states in which the salon may operate normally. */
export function subscriptionUsable(status: string, trialEndsAt: Date | null, periodEnd?: Date | null) {
  if (status === "active" || status === "past_due") return true;
  if (status === "trialing") return !trialEndsAt || trialEndsAt.getTime() > Date.now();
  // cancelled subscriptions keep working until the end of the paid period
  if (status === "cancelled") return !!periodEnd && periodEnd.getTime() > Date.now();
  return false;
}
