import { z } from "zod";
import { type Db, withTenant } from "@/core/db";
import { UserError } from "@/core/errors";
import { resolveFeatures, subscriptionUsable } from "@/core/features";
import { candidateStarts, computeSlots, loadDay, planAt, type Slot } from "./availability";
import { createAppointment, rescheduleAppointment, setAppointmentStatus } from "./appointments";
import { startOnlinePayment } from "./payments";
import { canTakeCards } from "./connect";
import { findOffer, offerDiscount, type Offer } from "./marketing";
import { stripe } from "@/core/billing/stripe";
import { dayStart } from "./time";

export type BookingSalon = {
  id: string; name: string; slug: string; timezone: string; currency: string; slot_interval_min: number; booking_lead_min: number;
  booking_window_days: number; cancel_notice_hours: number; cancellation_policy: string | null; allow_guest_booking: boolean;
  new_client_deposit_percent: number; booking_enabled: boolean; stripe_account_id: string | null; stripe_charges_enabled: boolean; payments_enabled: boolean;
  subscription_status: string; trial_ends_at: Date | null; features: Set<string>;
};

export async function bookingSalon(db: Db): Promise<BookingSalon> {
  const s = await db.one<Omit<BookingSalon, "features"> & { plan_code: string }>(
    `SELECT id, name, slug, timezone, currency, slot_interval_min, booking_lead_min, booking_window_days, cancel_notice_hours,
            cancellation_policy, allow_guest_booking, new_client_deposit_percent, booking_enabled, stripe_account_id, stripe_charges_enabled, payments_enabled,
            subscription_status, trial_ends_at, plan_code
       FROM salons WHERE id = app_salon_id()`,
  );
  const plan = await db.one<{ features: string[] }>(`SELECT features FROM plans WHERE code = $1`, [s.plan_code]);
  const ov = await db.query<{ feature: string; enabled: boolean }>(`SELECT feature, enabled FROM salon_feature_overrides`);
  return { ...s, features: resolveFeatures(plan.features, ov) };
}

/**
 * Whether online deposits can be asked for. In test mode (no Stripe keys) they always work so the
 * flow can be tried; live, the salon must have switched them on and finished Stripe setup.
 */
export function depositsLive(s: Pick<BookingSalon, "payments_enabled" | "stripe_account_id" | "stripe_charges_enabled">) {
  if (!stripe()) return true;
  return s.payments_enabled && canTakeCards(s);
}

export function onlineBookingOpen(s: BookingSalon) {
  return s.booking_enabled && s.features.has("online_booking") && subscriptionUsable(s.subscription_status, s.trial_ends_at);
}

export async function bookingMenu(salonId: string) {
  return withTenant(salonId, null, async (db) => {
    const salon = await bookingSalon(db);
    const services = await db.query<{
      id: string; name: string; description: string | null; category: string | null; category_sort: number | null;
      duration: number; price_pence: number; price_from: boolean; deposit_type: string; deposit_value: number; new_clients_only: boolean; patch_test_required: boolean;
    }>(
      `SELECT s.id, s.name, s.description, c.name AS category, c.sort AS category_sort,
              s.active_min + s.processing_min + s.finish_min AS duration, s.price_pence, s.price_from, s.deposit_type, s.deposit_value,
              s.new_clients_only, s.patch_test_required
         FROM services s LEFT JOIN service_categories c ON c.id = s.category_id
        WHERE s.active AND s.online_bookable
          AND EXISTS (SELECT 1 FROM staff_services ss JOIN staff st ON st.id = ss.staff_id AND st.active AND st.bookable WHERE ss.service_id = s.id)
        ORDER BY c.sort NULLS LAST, c.name, s.sort, s.name`,
    );
    const staff = await db.query<{ id: string; display_name: string; title: string | null; bio: string | null; color: string; service_ids: string[] }>(
      `SELECT st.id, st.display_name, st.title, st.bio, st.color, ARRAY(SELECT service_id FROM staff_services WHERE staff_id = st.id) AS service_ids
         FROM staff st WHERE st.active AND st.bookable ORDER BY st.sort, st.display_name`,
    );
    const hours = await db.query<{ weekday: number; opens: string; closes: string }>(
      `SELECT weekday, to_char(opens,'HH24:MI') AS opens, to_char(closes,'HH24:MI') AS closes FROM opening_hours ORDER BY weekday, opens`,
    );
    // don't promise a deposit step the salon can't take yet
    const takesDeposits = salon.features.has("deposits") && salon.features.has("payments") && depositsLive(salon);
    const shown = takesDeposits ? services : services.map((x) => ({ ...x, deposit_type: "none", deposit_value: 0 }));
    return { salon, services: shown, staff, hours };
  });
}

export function depositFor(services: { price_pence: number; deposit_type: string; deposit_value: number }[], newClientPercent: number, isNewClient: boolean) {
  let total = 0;
  let price = 0;
  for (const s of services) {
    price += s.price_pence;
    if (s.deposit_type === "fixed") total += Math.min(s.deposit_value, s.price_pence);
    else if (s.deposit_type === "percent") total += Math.round((s.price_pence * Math.min(s.deposit_value, 100)) / 100);
    else if (s.deposit_type === "full") total += s.price_pence;
  }
  if (isNewClient && newClientPercent > 0) total = Math.max(total, Math.round((price * newClientPercent) / 100));
  return Math.min(total, price);
}

const slotQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceIds: z.array(z.string().uuid()).min(1).max(6),
  staffId: z.string().uuid().nullable(),
});

function bookingWindow(s: BookingSalon) {
  const earliest = Date.now() + s.booking_lead_min * 60_000;
  const latest = dayStart(new Date().toISOString().slice(0, 10), s.timezone).plus({ days: s.booking_window_days + 1 }).toMillis();
  return { earliest, latest };
}

/** Public availability: start times for the chosen services on a date. */
export async function availableSlots(salonId: string, q: z.infer<typeof slotQuery>, excludeAppointmentId?: string): Promise<Slot[]> {
  const input = slotQuery.parse(q);
  return withTenant(salonId, null, async (db) => {
    const salon = await bookingSalon(db);
    if (!onlineBookingOpen(salon)) return [];
    const { earliest, latest } = bookingWindow(salon);
    if (dayStart(input.date, salon.timezone).toMillis() > latest) return [];
    let day;
    try {
      day = await loadDay(db, { date: input.date, tz: salon.timezone, serviceIds: input.serviceIds, onlineOnly: true, excludeAppointmentId });
    } catch {
      return [];
    }
    const candidates = candidateStarts(day.open, salon.slot_interval_min, earliest);
    return computeSlots({
      services: day.services, preferredStaffId: input.staffId, strictPreference: !!input.staffId, working: day.working,
      busy: day.busy, candidates, load: day.load,
    }).filter((s) => s.end <= latest);
  });
}

export const bookingRequest = z.object({
  serviceIds: z.array(z.string().uuid()).min(1).max(6),
  staffId: z.string().uuid().nullable(),
  start: z.number().int(),
  firstName: z.string().trim().min(1, "Enter your first name").max(80),
  lastName: z.string().trim().max(80).default(""),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  phone: z.string().trim().min(7, "Enter a mobile number").max(30),
  notes: z.string().trim().max(1000).optional().default(""),
  marketingEmail: z.boolean().default(false),
  marketingSms: z.boolean().default(false),
  acceptPolicy: z.literal(true, { message: "Please accept the booking policy" }),
  referrer: z.enum(["directory"]).optional(),
  offerCode: z.string().trim().max(24).optional().default(""),
});

/**
 * Create an online booking. Re-validates availability inside the transaction, finds or creates the
 * customer record (by email, within this salon only), takes a deposit where required.
 */
export async function createOnlineBooking(salonId: string, raw: unknown, opts: { userId?: string | null; returnBase: string; /** only when the signed-in user's verified email equals the booking email */ linkUserId?: string | null }) {
  const req = bookingRequest.parse(raw);
  return withTenant(salonId, opts.userId ?? null, async (db) => {
    const salon = await bookingSalon(db);
    if (!onlineBookingOpen(salon)) throw new UserError("Online booking is currently unavailable for this salon.");
    if (!salon.allow_guest_booking && !opts.userId) throw new UserError("Please sign in or create an account to book.", "login_required");
    const { earliest, latest } = bookingWindow(salon);
    if (req.start < earliest || req.start > latest) throw new UserError("That time can't be booked online. Please choose another time.");

    const date = new Date(req.start).toLocaleDateString("en-CA", { timeZone: salon.timezone });
    // serialise bookings for this salon briefly so two people can't grab the same slot between check and insert
    await db.query(`SELECT pg_advisory_xact_lock(hashtext(app_salon_id()::text))`);
    const day = await loadDay(db, { date, tz: salon.timezone, serviceIds: req.serviceIds, onlineOnly: true }).catch(() => {
      throw new UserError("One of the selected services is no longer available online.");
    });
    const slot = planAt(req.start, {
      services: day.services, preferredStaffId: req.staffId, strictPreference: !!req.staffId, working: day.working, busy: day.busy, load: day.load,
      candidates: [],
    });
    if (!slot || !day.open.some(([s, e]) => req.start >= s && req.start < e)) {
      throw new UserError("Sorry, that time has just been taken. Please choose another.", "slot_taken");
    }

    // customer: match by email within this salon
    let customer = await db.maybe<{ id: string; blocked: boolean; user_id: string | null }>(
      `SELECT id, blocked, user_id FROM customers WHERE email = $1 AND anonymised_at IS NULL`, [req.email],
    );
    if (customer?.blocked) throw new UserError("We couldn't complete this booking online. Please contact the salon.");
    if (!customer) {
      customer = await db.one(
        `INSERT INTO customers (salon_id, user_id, first_name, last_name, email, phone, accepts_email_marketing, accepts_sms_marketing, consent_recorded_at, source)
         VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7, now(), 'online') RETURNING id, blocked, user_id`,
        [opts.linkUserId ?? null, req.firstName, req.lastName, req.email, req.phone, req.marketingEmail, req.marketingSms],
      );
    } else {
      await db.query(
        `UPDATE customers SET phone = COALESCE(phone, $2), user_id = COALESCE(user_id, $3),
            accepts_email_marketing = accepts_email_marketing OR $4, accepts_sms_marketing = accepts_sms_marketing OR $5 WHERE id = $1`,
        [customer!.id, req.phone, opts.linkUserId ?? null, req.marketingEmail, req.marketingSms],
      );
    }
    const history = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM appointments WHERE customer_id = $1 AND status = 'completed'`, [customer!.id]);
    const isNew = history.n === 0;

    const svc = await db.query<{ id: string; price_pence: number; deposit_type: string; deposit_value: number; new_clients_only: boolean; name: string }>(
      `SELECT id, price_pence, deposit_type, deposit_value, new_clients_only, name FROM services WHERE id = ANY($1::uuid[])`, [req.serviceIds],
    );
    const nc = svc.find((s) => s.new_clients_only);
    if (nc && !isNew) throw new UserError(`${nc.name} is for new clients only.`);
    const priced = slot.items.map((it) => ({ ...svc.find((s) => s.id === it.serviceId)!, price_pence: it.price_pence }));
    // offer code: checked before anything is booked so the client can fix a typo
    let offer: Offer | null = null;
    let offerPence = 0;
    if (req.offerCode && salon.features.has("marketing")) {
      offer = await findOffer(db, req.offerCode);
      if (!offer) throw new UserError("That offer code isn't recognised.");
      const today = new Date().toLocaleDateString("en-CA", { timeZone: salon.timezone });
      const r = offerDiscount(offer, slot.items.reduce((a, it) => a + it.price_pence, 0), isNew, today);
      if ("error" in r) throw new UserError(r.error);
      offerPence = r.pence;
    }
    const canTakeDeposit = salon.features.has("deposits") && salon.features.has("payments") && depositsLive(salon);
    const fullPrice = slot.items.reduce((a, it) => a + it.price_pence, 0);
    const deposit = canTakeDeposit ? Math.min(depositFor(priced, salon.new_client_deposit_percent, isNew), fullPrice - offerPence) : 0;

    const appt = await createAppointment(db, {
      customerId: customer!.id,
      items: slot.items,
      source: "online",
      status: deposit > 0 ? "pending_payment" : "booked",
      customerNotes: req.notes || null,
      depositPence: deposit,
      holdMinutes: deposit > 0 ? 30 : 0,
      actor: { userId: opts.userId ?? null, label: `${req.firstName} (online)` },
    });
    if (req.referrer) await db.query(`UPDATE appointments SET referrer = $2 WHERE id = $1`, [appt.id, req.referrer]);
    if (offer && offerPence > 0) {
      await db.query(`UPDATE appointments SET discount_pence = $2, offer_id = $3 WHERE id = $1`, [appt.id, offerPence, offer.id]);
      await db.query(`UPDATE offers SET uses = uses + 1 WHERE id = $1`, [offer.id]);
    }
    const token = (await db.one<{ manage_token: string }>(`SELECT manage_token FROM appointments WHERE id = $1`, [appt.id])).manage_token;
    let payUrl: string | null = null;
    if (deposit > 0) {
      payUrl = await startOnlinePayment(db, {
        appointmentId: appt.id, amountPence: deposit, kind: "deposit", salonName: salon.name, currency: salon.currency,
        stripeAccountId: salon.stripe_account_id, customerEmail: req.email, returnPath: `/manage/${token}`,
      });
    }
    return { ref: appt.ref, manageToken: token, payUrl, deposit };
  });
}

// ---------------------------------------------------------------- self-service via manage link

export function canCustomerChange(startsAt: Date, noticeHours: number) {
  return startsAt.getTime() - Date.now() >= noticeHours * 3600_000;
}

export async function customerCancel(salonId: string, appointmentId: string, reason: string | null) {
  return withTenant(salonId, null, async (db) => {
    const salon = await bookingSalon(db);
    const a = await db.one<{ starts_at: Date; status: string }>(`SELECT starts_at, status FROM appointments WHERE id = $1`, [appointmentId]);
    if (!["booked", "confirmed", "pending_payment"].includes(a.status)) throw new UserError("This booking can't be cancelled online.");
    if (!canCustomerChange(a.starts_at, salon.cancel_notice_hours)) {
      throw new UserError(`Bookings can only be cancelled online up to ${salon.cancel_notice_hours} hours before. Please contact the salon.`);
    }
    await setAppointmentStatus(db, appointmentId, "cancelled", { actor: { userId: null, label: "Customer" }, reason, by: "customer" });
  });
}

export async function customerReschedule(salonId: string, appointmentId: string, newStart: number) {
  return withTenant(salonId, null, async (db) => {
    const salon = await bookingSalon(db);
    const a = await db.one<{ starts_at: Date; status: string }>(`SELECT starts_at, status FROM appointments WHERE id = $1`, [appointmentId]);
    if (!["booked", "confirmed"].includes(a.status)) throw new UserError("This booking can't be changed online.");
    if (!canCustomerChange(a.starts_at, salon.cancel_notice_hours)) {
      throw new UserError(`Bookings can only be changed online up to ${salon.cancel_notice_hours} hours before. Please contact the salon.`);
    }
    const { earliest, latest } = bookingWindow(salon);
    if (newStart < earliest || newStart > latest) throw new UserError("Please choose another time.");
    const items = await db.query<{ service_id: string; staff_id: string }>(`SELECT service_id, staff_id FROM appointment_items WHERE appointment_id = $1 ORDER BY sort`, [appointmentId]);
    const staffIds = [...new Set(items.map((i) => i.staff_id))];
    const date = new Date(newStart).toLocaleDateString("en-CA", { timeZone: salon.timezone });
    await db.query(`SELECT pg_advisory_xact_lock(hashtext(app_salon_id()::text))`);
    const day = await loadDay(db, { date, tz: salon.timezone, serviceIds: items.map((i) => i.service_id), onlineOnly: true, excludeAppointmentId: appointmentId });
    const slot = planAt(newStart, {
      services: day.services, preferredStaffId: staffIds.length === 1 ? staffIds[0] : null, strictPreference: staffIds.length === 1,
      working: day.working, busy: day.busy, candidates: [],
    });
    if (!slot) throw new UserError("Sorry, that time isn't available.");
    await rescheduleAppointment(db, appointmentId, { newStart, actor: { userId: null, label: "Customer" } });
  });
}
