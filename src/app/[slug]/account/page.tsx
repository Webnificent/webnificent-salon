import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession } from "@/core/auth/session";
import { system, withTenant } from "@/core/db";
import { salonBySlug } from "@/core/tenancy/resolve";
import { ActionForm, Submit } from "@/components/ActionForm";
import { customerSignupAction } from "@/app/(auth)/actions";
import { STATUS_LABEL, type Status } from "@/salon/appointments";
import { fmtDateTime, money } from "@/salon/time";
import { resendVerificationAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "My bookings", robots: { index: false } };

export default async function CustomerPortal({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const salon = await salonBySlug(slug);
  if (!salon) notFound();
  const s = await getSession();
  const brand = salon.brand_color;
  const header = (
    <header style={{ background: brand }} className="px-4 py-5 text-white">
      <div className="mx-auto flex max-w-2xl items-center justify-between"><Link href={`/${slug}`} className="text-lg font-bold">{salon.name}</Link>
        {s && <form action="/logout" method="post"><button className="text-sm text-white/80 hover:text-white">Sign out</button></form>}</div>
    </header>
  );
  if (!s || s.mfaPending) {
    return (
      <div className="min-h-screen bg-gray-50">{header}
        <main className="mx-auto grid max-w-2xl gap-4 px-4 py-6 sm:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h1 className="font-semibold">Sign in</h1>
            <p className="mt-1 text-sm text-gray-600">See and manage your bookings at {salon.name}.</p>
            <Link href={`/login?next=/${slug}/account`} className="mt-4 block rounded-lg py-2 text-center text-sm font-semibold text-white" style={{ background: brand }}>Sign in</Link>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="font-semibold">Create an account</h2>
            <ActionForm action={customerSignupAction} className="mt-3 space-y-2">
              <input type="hidden" name="next" value={`/${slug}/account`} />
              <input name="name" placeholder="Your name" className="input" required />
              <input name="email" type="email" placeholder="Email" className="input" required />
              <input name="phone" type="tel" placeholder="Mobile" className="input" />
              <input name="password" type="password" placeholder="Password (10+ characters)" className="input" minLength={10} required />
              <Submit className="btn-primary w-full">Create account</Submit>
            </ActionForm>
          </div>
        </main>
      </div>
    );
  }
  const u = await system.one<{ email_verified_at: Date | null }>(`SELECT email_verified_at FROM users WHERE id = $1`, [s.userId]);
  const appts = await withTenant(salon.id, s.userId, (db) => db.query<{ starts_at: Date; status: Status; ref: string; manage_token: string; total_pence: number; services: string }>(
    `SELECT a.starts_at, a.status, a.ref, a.manage_token, a.total_pence, (SELECT string_agg(service_name, ', ' ORDER BY sort) FROM appointment_items WHERE appointment_id = a.id) AS services
       FROM appointments a JOIN customers c ON c.id = a.customer_id WHERE c.user_id = $1 ORDER BY a.starts_at DESC LIMIT 100`, [s.userId]));
  const upcoming = appts.filter((a) => a.starts_at > new Date() && ["booked", "confirmed", "pending_payment"].includes(a.status)).reverse();
  const past = appts.filter((a) => !upcoming.includes(a));
  return (
    <div className="min-h-screen bg-gray-50">{header}
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <div className="flex items-center justify-between"><h1 className="text-xl font-bold">Hi {s.name.split(" ")[0]}</h1>
          <Link href={`/${slug}`} className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: brand }}>Book again</Link></div>
        {!u.email_verified_at && (
          <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
            Please confirm your email address. We'll then show all bookings made with {s.email}.
            <ActionForm action={resendVerificationAction} className="mt-2"><Submit className="btn-secondary btn-sm">Resend email</Submit></ActionForm>
          </div>
        )}
        <section className="rounded-xl border border-gray-200 bg-white">
          <h2 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold">Upcoming</h2>
          {upcoming.length === 0 ? <p className="px-4 py-4 text-sm text-gray-500">No upcoming appointments.</p> : upcoming.map((a) => (
            <Link key={a.ref} href={`/manage/${a.manage_token}`} className="flex items-center justify-between border-b border-gray-50 px-4 py-3 text-sm hover:bg-gray-50">
              <span><span className="block font-medium">{fmtDateTime(a.starts_at, salon.timezone)}</span><span className="text-gray-600">{a.services}</span></span>
              <span className="text-xs text-gray-500">{STATUS_LABEL[a.status]} ›</span>
            </Link>
          ))}
        </section>
        <section className="rounded-xl border border-gray-200 bg-white">
          <h2 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold">History</h2>
          {past.length === 0 ? <p className="px-4 py-4 text-sm text-gray-500">Nothing yet.</p> : past.map((a) => (
            <div key={a.ref} className="flex items-center justify-between border-b border-gray-50 px-4 py-3 text-sm">
              <span><span className="block">{fmtDateTime(a.starts_at, salon.timezone)}</span><span className="text-gray-600">{a.services}</span></span>
              <span className="text-right text-xs text-gray-500">{money(a.total_pence)}<span className="block">{STATUS_LABEL[a.status]}</span></span>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
