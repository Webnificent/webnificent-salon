import Link from "next/link";
import { notFound } from "next/navigation";
import type { PublicSalon } from "@/core/tenancy/resolve";
import { getSession } from "@/core/auth/session";
import { system } from "@/core/db";
import { bookingMenu, onlineBookingOpen } from "@/salon/booking";
import { BookingFlow } from "./BookingFlow";
import { bookAction } from "@/app/book-actions";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Public booking page shared by /{slug}, custom domains and the embeddable widget. */
export async function SalonBookingPage({ salon, embed = false, basePath }: { salon: PublicSalon | null; embed?: boolean; basePath: string }) {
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
      user={user} loginHref={`/login?next=${encodeURIComponent(basePath)}`} book={bookAction}
    />
  ) : (
    <div className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-600">
      Online booking isn't available right now.{salon.phone && <> Please call <a href={`tel:${salon.phone}`} className="font-medium underline">{salon.phone}</a>.</>}
    </div>
  );

  if (embed) return <div className="min-h-screen bg-white p-4">{flow}</div>;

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
          </div>
          <Link href={`${basePath.replace(/\/$/, "")}/account`} className="hidden rounded-lg bg-white/15 px-3 py-1.5 text-sm font-medium hover:bg-white/25 sm:block">My bookings</Link>
        </div>
      </header>
      <main className="mx-auto grid max-w-3xl gap-6 px-4 py-6">
        <section>
          <h2 className="mb-3 text-lg font-semibold">Book an appointment</h2>
          {flow}
        </section>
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
