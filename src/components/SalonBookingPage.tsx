import Link from "next/link";
import { notFound } from "next/navigation";
import type { PublicSalon } from "@/core/tenancy/resolve";
import { getSession } from "@/core/auth/session";
import { system } from "@/core/db";
import { bookingMenu, onlineBookingOpen } from "@/salon/booking";
import { BookingFlow } from "./BookingFlow";
import { bookAction } from "@/app/book-actions";
import { publicReviews } from "@/salon/reviews";
import { Stars } from "./Stars";
import { InstallApp } from "./InstallApp";
import { fmtDate } from "@/salon/time";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Public booking page shared by /{slug}, custom domains and the embeddable widget. */
export async function SalonBookingPage({ salon, embed = false, basePath, referrer, offerCode }: { salon: PublicSalon | null; embed?: boolean; basePath: string; referrer?: "directory"; offerCode?: string }) {
  if (!salon) notFound();
  const menu = await bookingMenu(salon.id);
  const s = await getSession();
  const user = s && !s.mfaPending ? await system.maybe<{ name: string; email: string; phone: string | null }>(`SELECT name, email, phone FROM users WHERE id = $1`, [s.userId]) : null;
  const open = onlineBookingOpen(menu.salon);
  const brand = salon.brand_color;

  const flow = open && menu.services.length > 0 ? (
    <BookingFlow
      slug={salon.slug} salonName={salon.name} tz={salon.timezone} brand={brand} services={menu.services} staff={menu.staff}
      windowDays={menu.salon.booking_window_days} policy={menu.salon.cancellation_policy} allowGuest={menu.salon.allow_guest_booking}
      user={user} loginHref={`/login?next=${encodeURIComponent(basePath)}`} book={bookAction} referrer={referrer}
      offers={{ enabled: menu.salon.features.has("marketing"), code: offerCode && /^[A-Za-z0-9_-]{3,24}$/.test(offerCode) ? offerCode : undefined }}
    />
  ) : (
    <div className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-600">
      Online booking isn't available right now.{salon.phone && <> Please call <a href={`tel:${salon.phone}`} className="font-medium underline">{salon.phone}</a>.</>}
    </div>
  );

  if (embed) return <div className="min-h-screen bg-white p-4">{flow}</div>;
  const reviews = await publicReviews(salon.id);

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="text-white" style={{ background: `linear-gradient(135deg, ${brand}, ${brand}dd)` }}>
        <div className="mx-auto flex max-w-3xl items-center gap-4 px-4 py-8">
          {salon.logo_url ? <img src={salon.logo_url} alt="" className="h-16 w-16 rounded-2xl bg-white object-cover" /> :
            <span className="grid h-16 w-16 place-items-center rounded-2xl bg-white/20 text-2xl font-bold">{salon.name.slice(0, 1)}</span>}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-bold">{salon.name}</h1>
            {salon.tagline && <p className="text-sm text-white/85">{salon.tagline}</p>}
            {salon.address && <p className="mt-0.5 text-xs text-white/75">{salon.address}</p>}
            {reviews.n > 0 && <a href="#reviews" className="mt-1 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-xs font-semibold text-gray-900"><Stars rating={reviews.rating!} size="text-xs" /> {reviews.rating!.toFixed(1)} · {reviews.n} review{reviews.n === 1 ? "" : "s"}</a>}
          </div>
          <div className="flex flex-col items-end gap-2">
            <Link href={`${basePath.replace(/\/$/, "")}/account`} className="hidden rounded-lg bg-white/15 px-3 py-1.5 text-sm font-medium hover:bg-white/25 sm:block">My bookings</Link>
            <InstallApp salonName={salon.name} />
          </div>
        </div>
      </header>
      <main className="mx-auto grid max-w-3xl gap-6 px-4 py-6">
        <section>
          <h2 className="mb-3 text-lg font-semibold">Book an appointment</h2>
          {flow}
        </section>
        {salon.listing_about && (
          <section className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
            <h3 className="mb-1 font-semibold">About {salon.name}</h3>
            <p className="whitespace-pre-line text-gray-700">{salon.listing_about}</p>
          </section>
        )}
        {reviews.n > 0 && (
          <section id="reviews" className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className="text-3xl font-bold">{reviews.rating!.toFixed(1)}</p>
                <Stars rating={reviews.rating!} />
                <p className="text-xs text-gray-500">{reviews.n} verified review{reviews.n === 1 ? "" : "s"}</p>
              </div>
              <ul className="min-w-40 flex-1 space-y-0.5 text-xs">
                {reviews.dist.map((c, i) => (
                  <li key={i} className="flex items-center gap-2"><span className="w-3">{5 - i}</span>
                    <span className="h-1.5 flex-1 rounded-full bg-gray-100"><span className="block h-1.5 rounded-full bg-amber-400" style={{ width: `${reviews.n ? (c / reviews.n) * 100 : 0}%` }} /></span>
                    <span className="w-6 text-right text-gray-500">{c}</span></li>
                ))}
              </ul>
            </div>
            <ul className="mt-4 divide-y divide-gray-100">
              {reviews.latest.map((r) => (
                <li key={r.id} className="py-3">
                  <div className="flex items-center justify-between gap-2"><Stars rating={r.rating} /><span className="text-xs text-gray-500">{fmtDate(r.created_at, salon.timezone)}</span></div>
                  {r.comment && <p className="mt-1 text-gray-800">{r.comment}</p>}
                  <p className="mt-1 text-xs text-gray-500">{r.author_name}{r.staff ? ` · with ${r.staff}` : ""} · <span className="text-emerald-700">✓ Verified visit</span></p>
                  {r.reply && <p className="mt-2 rounded-lg bg-gray-50 p-2 text-xs text-gray-700"><span className="font-medium">Reply from {salon.name}:</span> {r.reply}</p>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-gray-500">Only clients who completed an appointment can leave a review.</p>
          </section>
        )}
        <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
            <h3 className="mb-2 font-semibold">Opening hours</h3>
            <ul className="space-y-0.5">
              {DAYS.map((d, i) => {
                const h = menu.hours.filter((x) => x.weekday === i + 1);
                return <li key={d} className="flex justify-between"><span>{d}</span><span className="text-gray-600">{h.length ? h.map((x) => `${x.opens}–${x.closes}`).join(", ") : "Closed"}</span></li>;
              })}
            </ul>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
            <h3 className="mb-2 font-semibold">Contact</h3>
            {salon.phone && <p><a href={`tel:${salon.phone}`} className="underline">{salon.phone}</a></p>}
            {salon.email && <p><a href={`mailto:${salon.email}`} className="underline">{salon.email}</a></p>}
            {menu.salon.cancellation_policy && <p className="mt-3 text-xs text-gray-500">{menu.salon.cancellation_policy}</p>}
            <Link href={`${basePath.replace(/\/$/, "")}/account`} className="mt-3 inline-block font-medium underline sm:hidden">My bookings</Link>
          </div>
        </section>
      </main>
      <footer className="pb-8 text-center text-xs text-gray-400">Bookings powered by <a href="/" className="underline">Webnificent</a></footer>
    </div>
  );
}
