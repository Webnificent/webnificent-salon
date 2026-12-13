import Link from "next/link";
import { Logo } from "@/components/ui";
import { system } from "@/core/db";
import { money } from "@/salon/time";

export const dynamic = "force-dynamic";

const FEATURES = [
  ["Smart diary", "Day, week and month views with drag-and-drop, colour processing time, breaks, holidays and double-booking protection built in."],
  ["Online booking 24/7", "Your own booking page, a button for your website and Instagram, real-time availability and deposits to stop no-shows."],
  ["Clients that come back", "Full client history, allergies, notes, spend and visit tracking, with GDPR export and deletion tools."],
  ["Payments & checkout", "Self-serve card payments paid straight to your bank, deposits, card payment links, retail stock, split bills and refunds."],
  ["Automatic reminders", "Confirmations, reminders and change notices by email and text, sent for you."],
  ["Get found by new clients", "A free listing in the Webnificent salon directory, with verified reviews from real clients on your booking page."],
  ["Your own client app", "Clients add your salon to their phone's home screen in one tap: your name, your colours, booking always to hand."],
  ["Marketing that fills gaps", "Offer codes, email and text campaigns, and automatic \"we miss you\" and birthday messages to clients who opted in."],
  ["Your whole team", "Rotas, working hours, holidays, individual diaries and the right access for every role."],
];

export default async function Home() {
  const plans = await system.query<{ code: string; name: string; price_pence: number; max_staff: number | null }>(`SELECT code, name, price_pence, max_staff FROM plans WHERE public ORDER BY sort`);
  return (
    <div className="bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5">
        <Logo />
        <nav className="flex items-center gap-2 text-sm">
          <Link href="/salons" className="btn-ghost hidden sm:inline-flex">Find a salon</Link>
          <a href="#pricing" className="btn-ghost hidden sm:inline-flex">Pricing</a>
          <Link href="/login" className="btn-ghost">Sign in</Link>
          <Link href="/signup" className="btn-primary">Start free trial</Link>
        </nav>
      </header>
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-10 text-center sm:pt-16">
        <p className="mx-auto inline-block rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">No commission on your bookings. Ever.</p>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-extrabold tracking-tight text-ink sm:text-6xl">Your salon. Your clients. Your business. All in one place.</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-muted">Appointments, online booking, clients, staff, payments and reminders in one beautifully simple system, for one transparent monthly price.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/signup" className="btn-primary px-6 py-3 text-base">Start your 14-day free trial</Link>
          <a href="#features" className="btn-secondary px-6 py-3 text-base">See what's included</a>
        </div>
        <p className="mt-3 text-xs text-muted">No card needed. Set up in minutes.</p>
      </section>
      <section id="features" className="bg-canvas py-16">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-center text-3xl font-bold">Built around the way salons really work</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(([t, d]) => (
              <div key={t} className="card p-5"><h3 className="font-semibold">{t}</h3><p className="mt-2 text-sm text-muted">{d}</p></div>
            ))}
          </div>
        </div>
      </section>
      <section id="pricing" className="py-16">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-center text-3xl font-bold">Simple, transparent pricing</h2>
          <p className="mt-2 text-center text-muted">Every plan includes the diary, online booking, clients, payments and reminders.</p>
          <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {plans.map((p) => (
              <div key={p.code} className={`card flex flex-col p-5 ${p.code === "business" ? "border-brand ring-2 ring-brand/20" : ""}`}>
                <p className="font-semibold">{p.name}</p>
                <p className="mt-2 text-3xl font-bold">{money(p.price_pence)}<span className="text-sm font-normal text-muted">{p.code === "enterprise" ? "+" : ""}/mo</span></p>
                <p className="mt-1 text-sm text-muted">{p.max_staff == null ? "Multiple locations" : p.max_staff === 1 ? "1 user" : `Up to ${p.max_staff} staff`}</p>
                <Link href={`/signup?plan=${p.code}`} className="btn-secondary mt-5">Choose {p.name}</Link>
              </div>
            ))}
          </div>
        </div>
      </section>
      <footer className="border-t border-line py-8 text-center text-sm text-muted">© {new Date().getFullYear()} Webnificent. The complete salon management platform.</footer>
    </div>
  );
}
