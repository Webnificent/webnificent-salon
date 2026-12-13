import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { system, withTenant } from "@/core/db";
import { ManageActions } from "@/components/ManageBooking";
import { bookingMenu, canCustomerChange } from "@/salon/booking";
import { STATUS_LABEL, type Status } from "@/salon/appointments";
import { appointmentBalance } from "@/salon/payments";
import { fmtDateTime, money } from "@/salon/time";
import { manageCancelAction, manageRescheduleAction, payDepositAction, reviewAction } from "@/app/book-actions";
import { ReviewForm } from "@/components/ReviewForm";
import { InstallApp } from "@/components/InstallApp";
import { Stars } from "@/components/Stars";
import { canReview, reviewForAppointment } from "@/salon/reviews";

export const dynamic = "force-dynamic";
/** Installable as the salon's own app, like its booking page. */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const base: Metadata = { title: "Your booking", robots: { index: false } };
  if (!/^[0-9a-f]{36}$/.test(token)) return base;
  const s = await system.maybe<{ slug: string; name: string }>(
    `SELECT s.slug, s.name FROM appointments a JOIN salons s ON s.id = a.salon_id WHERE a.manage_token = $1`, [token]);
  return s ? { ...base, manifest: `/${s.slug}/manifest.webmanifest`, appleWebApp: { capable: true, title: s.name }, icons: { apple: `/${s.slug}/app-icon?size=192` } } : base;
}

export default async function Manage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string>> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f]{36}$/.test(token)) notFound();
  const ref = await system.maybe<{ id: string; salon_id: string }>(`SELECT id, salon_id FROM appointments WHERE manage_token = $1`, [token]);
  if (!ref) notFound();
  const d = await withTenant(ref.salon_id, null, async (db) => {
    const a = await db.one<{ ref: string; status: Status; starts_at: Date; ends_at: Date; deposit_pence: number; total_pence: number; first_name: string | null }>(
      `SELECT a.ref, a.status, a.starts_at, a.ends_at, a.deposit_pence, a.total_pence, c.first_name FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = $1`, [ref.id]);
    const items = await db.query<{ service_name: string; staff: string; service_id: string; staff_id: string }>(
      `SELECT i.service_name, s.display_name AS staff, i.service_id, i.staff_id FROM appointment_items i JOIN staff s ON s.id = i.staff_id WHERE i.appointment_id = $1 ORDER BY i.sort`, [ref.id]);
    const salon = await db.one<{ name: string; slug: string; timezone: string; brand_color: string; phone: string | null; cancel_notice_hours: number; cancellation_policy: string | null; address: string | null }>(
      `SELECT name, slug, timezone, brand_color, phone, cancel_notice_hours, cancellation_policy, address FROM salons WHERE id = app_salon_id()`);
    return { a, items, salon, balance: await appointmentBalance(db, ref.id), review: await reviewForAppointment(db, ref.id) };
  });
  const { a, items, salon, balance, review } = d;
  const live = ["booked", "confirmed", "pending_payment"].includes(a.status);
  const canChange = live && canCustomerChange(a.starts_at, salon.cancel_notice_hours);
  const menu = live ? await bookingMenu(ref.salon_id) : null;
  const staffIds = [...new Set(items.map((i) => i.staff_id))];
  const banner = sp.booked ? "You're booked in! A confirmation is on its way." : sp.paid ? "Thanks, your payment has been received." : sp.reviewed ? "Thank you for your review!" : sp.moved ? "Your appointment has been moved." : sp.cancelled ? "Your appointment has been cancelled." : null;

  return (
    <div className="min-h-screen bg-gray-50">
      <header style={{ background: salon.brand_color }} className="px-4 py-5 text-white">
        <div className="mx-auto max-w-lg"><Link href={`/${salon.slug}`} className="text-lg font-bold">{salon.name}</Link></div>
      </header>
      <main className="mx-auto max-w-lg space-y-4 px-4 py-6">
        {banner && <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{banner}</div>}
        {a.status === "pending_payment" && !sp.paid && <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Your time is held for a short while. Pay the {money(a.deposit_pence)} deposit to confirm it.</div>}
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-xs uppercase tracking-wide text-gray-500">Booking {a.ref} · {STATUS_LABEL[a.status]}</p>
          <p className="mt-1 text-xl font-bold">{fmtDateTime(a.starts_at, salon.timezone)}</p>
          <ul className="mt-2 text-sm text-gray-700">{items.map((i, k) => <li key={k}>{i.service_name} with {i.staff}</li>)}</ul>
          <div className="mt-3 border-t border-gray-100 pt-3 text-sm">
            <div className="flex justify-between"><span>Total</span><span>{money(a.total_pence)}</span></div>
            {balance.paid > 0 && <div className="flex justify-between text-gray-600"><span>Paid</span><span>{money(balance.paid - balance.refunded)}</span></div>}
            {live && <div className="flex justify-between font-semibold"><span>To pay at the salon</span><span>{money(balance.outstanding)}</span></div>}
          </div>
          {salon.address && <p className="mt-3 text-xs text-gray-500">{salon.address}</p>}
          {live && <a href={`/manage/${token}/calendar.ics`} className="mt-3 inline-block text-sm font-medium underline">Add to calendar</a>}
        </div>
        {live && menu && (
          <ManageActions
            token={token} canChange={canChange} pendingPayment={a.status === "pending_payment"} brand={salon.brand_color}
            cancel={manageCancelAction} pay={payDepositAction} reschedule={manageRescheduleAction}
            serviceIds={items.map((i) => i.service_id)} staffId={staffIds.length === 1 ? staffIds[0] : null}
            flow={{ slug: salon.slug, salonName: salon.name, tz: salon.timezone, brand: salon.brand_color, services: menu.services, staff: menu.staff,
              windowDays: menu.salon.booking_window_days, policy: null, allowGuest: true, user: null, loginHref: "/login" }}
          />
        )}
        {live && !canChange && <p className="text-sm text-gray-600">Need to change or cancel? It's less than {salon.cancel_notice_hours} hours to go, so please contact the salon{salon.phone ? <> on <a href={`tel:${salon.phone}`} className="underline">{salon.phone}</a></> : ""}.</p>}
        {review ? (
          <div id="review" className="rounded-xl border border-gray-200 bg-white p-5 text-sm">
            <p className="font-semibold">Your review</p>
            <p className="mt-1"><Stars rating={review.rating} size="text-lg" /></p>
            {review.comment && <p className="mt-1 text-gray-700">{review.comment}</p>}
            {review.reply && <p className="mt-3 rounded-lg bg-gray-50 p-3 text-gray-700"><span className="font-medium">{salon.name} replied:</span> {review.reply}</p>}
          </div>
        ) : canReview(a) && (
          <div id="review"><ReviewForm token={token} brand={salon.brand_color} staff={items[0]?.staff ?? null} submit={reviewAction} /></div>
        )}
        {!live && <Link href={`/${salon.slug}`} className="block rounded-xl py-3 text-center text-sm font-semibold text-white" style={{ background: salon.brand_color }}>Book another appointment</Link>}
        <InstallApp salonName={salon.name} variant="card" />
        {salon.cancellation_policy && <p className="text-xs text-gray-500">{salon.cancellation_policy}</p>}
      </main>
    </div>
  );
}
