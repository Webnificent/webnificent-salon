import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui";
import { directoryCities, searchDirectory } from "@/salon/directory";
import { money } from "@/salon/time";
import { Stars } from "@/components/Stars";

export const dynamic = "force-dynamic";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ city?: string; q?: string }> }): Promise<Metadata> {
  const { city } = await searchParams;
  const where = city ? ` in ${city.slice(0, 40)}` : "";
  return {
    title: { absolute: `Hair salons${where}: book online · Webnificent` },
    description: `Find a hair salon${where} and book online in seconds. See prices, real reviews from verified clients and free times.`,
  };
}

export default async function Directory({ searchParams }: { searchParams: Promise<{ city?: string; q?: string }> }) {
  const sp = await searchParams;
  const [salons, cities] = await Promise.all([searchDirectory({ q: sp.q, city: sp.city }), directoryCities()]);
  const heading = sp.city ? `Hair salons in ${sp.city}` : sp.q ? `Salons matching “${sp.q}”` : "Find a salon near you";
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <Logo />
          <Link href="/" className="text-sm text-muted hover:text-ink">For salon owners</Link>
        </div>
      </header>
      <section className="bg-gradient-to-br from-[#0e6b6b] to-[#0b5252] text-white">
        <div className="mx-auto max-w-5xl px-4 py-10">
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{heading}</h1>
          <p className="mt-2 text-white/85">Book online in seconds. Real prices, real reviews from verified clients, instant confirmation.</p>
          <form action="/salons" className="mt-6 flex flex-col gap-2 rounded-2xl bg-white p-2 sm:flex-row">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Salon or treatment, e.g. balayage" aria-label="Salon or treatment" className="flex-1 rounded-xl px-3 py-2.5 text-sm text-ink outline-none" />
            <input name="city" defaultValue={sp.city ?? ""} placeholder="Town or city" aria-label="Town or city" className="rounded-xl px-3 py-2.5 text-sm text-ink outline-none sm:w-48 sm:border-l sm:border-gray-200" />
            <button className="rounded-xl bg-[#0e6b6b] px-5 py-2.5 text-sm font-semibold text-white">Search</button>
          </form>
        </div>
      </section>
      <main className="mx-auto max-w-5xl px-4 py-8">
        {cities.length > 0 && (
          <div className="mb-6 flex flex-wrap gap-2 text-sm">
            {(sp.city || sp.q) && <Link href="/salons" className="rounded-full border border-gray-300 bg-white px-3 py-1">All salons</Link>}
            {cities.map((c) => (
              <Link key={c.city} href={`/salons?city=${encodeURIComponent(c.city)}`} className={`rounded-full border px-3 py-1 ${sp.city?.toLowerCase() === c.city.toLowerCase() ? "border-[#0e6b6b] bg-[#0e6b6b] text-white" : "border-gray-300 bg-white"}`}>
                {c.city} <span className="opacity-60">{c.n}</span>
              </Link>
            ))}
          </div>
        )}
        {salons.length === 0 ? (
          <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center">
            <p className="font-semibold">No salons found{sp.city ? ` in ${sp.city}` : ""} yet.</p>
            <p className="mt-1 text-sm text-gray-600">Try another town or treatment. <Link href="/salons" className="underline">See all salons</Link></p>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {salons.map((s) => (
              <li key={s.id}>
                <Link href={`/${s.slug}?from=directory`} className="flex h-full gap-4 rounded-2xl border border-gray-200 bg-white p-4 transition hover:border-gray-300 hover:shadow-sm">
                  {s.logo_url ? <img src={s.logo_url} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" /> :
                    <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl text-2xl font-bold text-white" style={{ background: s.brand_color }}>{s.name.slice(0, 1)}</span>}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{s.name}</p>
                    <p className="text-xs text-gray-500">{[s.city, s.address?.split(",")[0]].filter(Boolean).join(" · ")}</p>
                    <p className="mt-1 text-sm">
                      {s.review_count > 0 ? <><Stars rating={s.rating!} /> <span className="font-medium">{s.rating!.toFixed(1)}</span> <span className="text-gray-500">({s.review_count})</span></> : <span className="text-xs text-gray-500">New on Webnificent</span>}
                    </p>
                    {(s.tagline || s.listing_about) && <p className="mt-1 line-clamp-2 text-sm text-gray-600">{s.tagline ?? s.listing_about}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {s.categories.slice(0, 4).map((c) => <span key={c} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{c}</span>)}
                      {s.from_pence != null && <span className="ml-auto text-sm font-medium">from {money(s.from_pence)}</span>}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-10 rounded-2xl border border-gray-200 bg-white p-6 text-center">
          <p className="font-semibold">Own a salon?</p>
          <p className="mt-1 text-sm text-gray-600">Get listed here for free with Webnificent. No commission on bookings, ever.</p>
          <Link href="/signup" className="btn-primary mt-3 inline-flex">Start your free trial</Link>
        </div>
      </main>
    </div>
  );
}
