"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { DateTime } from "luxon";

type Service = {
  id: string; name: string; description: string | null; category: string | null; duration: number; price_pence: number; price_from: boolean;
  deposit_type: string; deposit_value: number; new_clients_only: boolean; patch_test_required: boolean;
};
type Staff = { id: string; display_name: string; title: string | null; bio: string | null; color: string; service_ids: string[] };
type Slot = { start: number; end: number; staff: string[] };

export type BookingFlowProps = {
  slug: string;
  salonName: string;
  tz: string;
  brand: string;
  services: Service[];
  staff: Staff[];
  windowDays: number;
  policy: string | null;
  allowGuest: boolean;
  user: { name: string; email: string; phone: string | null } | null;
  loginHref: string;
  /** where the client found the salon (e.g. the Webnificent directory), recorded on the booking */
  referrer?: "directory";
  /** show an offer code box (salons with marketing tools); prefilled from a campaign link */
  offers?: { enabled: boolean; code?: string };
  book: (slug: string, payload: unknown) => Promise<{ error?: string; redirect?: string }>;
  /** reschedule mode: fixed services, returns chosen start */
  reschedule?: { token: string; serviceIds: string[]; staffId: string | null; onPick: (token: string, start: number) => Promise<{ error?: string; redirect?: string }> };
};

const money = (p: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(p / 100);
const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m} min`);

export function BookingFlow(p: BookingFlowProps) {
  const [step, setStep] = useState<"services" | "staff" | "time" | "details">(p.reschedule ? "time" : "services");
  const [selected, setSelected] = useState<string[]>(p.reschedule?.serviceIds ?? []);
  const [staffId, setStaffId] = useState<string | null>(p.reschedule?.staffId ?? null);
  const today = DateTime.now().setZone(p.tz).startOf("day");
  const [date, setDate] = useState(today.toISODate()!);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [cat, setCat] = useState<string>("all");
  // until the client picks a date themselves, skip forward past days with nothing free (e.g. today after closing)
  const [autoDays, setAutoDays] = useState(14);

  const chosen = p.services.filter((s) => selected.includes(s.id));
  const total = chosen.reduce((a, s) => a + s.price_pence, 0);
  const duration = chosen.reduce((a, s) => a + s.duration, 0);
  const eligibleStaff = p.staff.filter((s) => selected.every((id) => s.service_ids.includes(id)));
  const categories = useMemo(() => [...new Set(p.services.map((s) => s.category ?? "Services"))], [p.services]);
  const depositGuess = chosen.reduce((a, s) => a + (s.deposit_type === "fixed" ? Math.min(s.deposit_value, s.price_pence) : s.deposit_type === "percent" ? Math.round((s.price_pence * s.deposit_value) / 100) : s.deposit_type === "full" ? s.price_pence : 0), 0);

  useEffect(() => {
    if (step !== "time" || selected.length === 0) return;
    let cancelled = false;
    setSlots(null);
    const q = new URLSearchParams({ date, services: selected.join(","), ...(staffId ? { staff: staffId } : {}), ...(p.reschedule ? { manage: p.reschedule.token } : {}) });
    fetch(`/api/book/${p.slug}/slots?${q}`).then((r) => r.json()).then((d) => {
      if (cancelled) return;
      const list: Slot[] = d.slots ?? [];
      if (list.length === 0 && autoDays > 0) {
        setAutoDays((n) => n - 1);
        setDate(DateTime.fromISO(date).plus({ days: 1 }).toISODate()!);
        return;
      }
      setSlots(list);
    }).catch(() => !cancelled && setSlots([]));
    return () => { cancelled = true; };
  }, [step, date, selected, staffId, p.slug, p.reschedule]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = Array.from({ length: Math.min(p.windowDays + 1, 60) }, (_, i) => today.plus({ days: i }));
  const accent = { backgroundColor: p.brand };

  function toggle(id: string) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(0, 6)));
  }

  function submit(form: FormData) {
    if (!slot) return;
    setError(null);
    start(async () => {
      const r = await p.book(p.slug, {
        serviceIds: selected, staffId, start: slot.start,
        firstName: String(form.get("firstName") ?? ""), lastName: String(form.get("lastName") ?? ""), email: String(form.get("email") ?? ""),
        phone: String(form.get("phone") ?? ""), notes: String(form.get("notes") ?? ""),
        marketingEmail: form.get("marketingEmail") === "on", marketingSms: form.get("marketingSms") === "on", acceptPolicy: form.get("acceptPolicy") === "on",
        referrer: p.referrer,
        offerCode: String(form.get("offerCode") ?? ""),
      });
      if (r.error) { setError(r.error); if (/taken|available/.test(r.error)) { setSlot(null); setStep("time"); } }
      else if (r.redirect) window.location.href = r.redirect;
    });
  }

  function pickReschedule(s: Slot) {
    if (!p.reschedule) return;
    setError(null);
    start(async () => {
      const r = await p.reschedule!.onPick(p.reschedule!.token, s.start);
      if (r.error) setError(r.error);
      else if (r.redirect) window.location.href = r.redirect;
    });
  }

  const order = ["services", "staff", "time", "details"] as const;
  const reached = order.indexOf(step);
  // earlier steps are always clickable; "Team" also once a service is chosen
  const canGo = (i: number) => i < reached || (i === 1 && selected.length > 0);
  const Steps = !p.reschedule && (
    <ol className="mb-5 flex gap-1 text-xs font-medium">
      {order.map((s, i) => {
        const label = `${i + 1}. ${s === "services" ? "Services" : s === "staff" ? "Team" : s === "time" ? "Time" : "Details"}`;
        const current = step === s;
        return (
          <li key={s} className="flex-1">
            <button type="button" disabled={!current && !canGo(i)} onClick={() => setStep(s)} aria-current={current ? "step" : undefined}
              className={`w-full rounded-full py-1 text-center ${current ? "text-white" : canGo(i) ? "bg-gray-200 text-gray-800 hover:bg-gray-300" : "bg-gray-100 text-gray-400"}`}
              style={current ? accent : undefined}>{label}</button>
          </li>
        );
      })}
    </ol>
  );

  return (
    <div>
      {Steps}
      {error && <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}

      {step === "services" && (
        <div>
          {selected.length === 0 && <p className="mb-3 text-sm text-gray-600">Tap a service to choose it, then press <strong>Continue</strong>.</p>}
          {categories.length > 1 && (
            <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 text-sm">
              {["all", ...categories].map((c) => (
                <button key={c} type="button" onClick={() => setCat(c)} className={`whitespace-nowrap rounded-full border px-3 py-1 ${cat === c ? "border-transparent text-white" : "border-gray-200 bg-white"}`} style={cat === c ? accent : undefined}>
                  {c === "all" ? "All" : c}
                </button>
              ))}
            </div>
          )}
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
            {p.services.filter((s) => cat === "all" || (s.category ?? "Services") === cat).map((s) => {
              const on = selected.includes(s.id);
              return (
                <li key={s.id}>
                  <button type="button" onClick={() => toggle(s.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50" aria-pressed={on}>
                    <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border text-xs text-white ${on ? "border-transparent" : "border-gray-300"}`} style={on ? accent : undefined}>{on ? "✓" : ""}</span>
                    <span className="flex-1">
                      <span className="block font-medium">{s.name}</span>
                      <span className="block text-xs text-gray-500">{mins(s.duration)}{s.deposit_type !== "none" ? " · deposit required" : ""}{s.new_clients_only ? " · new clients" : ""}{s.patch_test_required ? " · patch test needed" : ""}</span>
                      {s.description && <span className="mt-1 block text-xs text-gray-600">{s.description}</span>}
                    </span>
                    <span className="whitespace-nowrap text-sm font-semibold">{s.price_from ? "from " : ""}{money(s.price_pence)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <StickyBar show={selected.length > 0} label={`${selected.length} service${selected.length > 1 ? "s" : ""} · ${mins(duration)} · ${money(total)}`} accent={p.brand}
            onNext={() => { setStaffId(null); setStep(p.staff.length > 1 ? "staff" : "time"); }} />
        </div>
      )}

      {step === "staff" && (
        <div>
          <button type="button" className="mb-3 text-sm text-gray-500" onClick={() => setStep("services")}>← Back</button>
          <div className="grid gap-2 sm:grid-cols-2">
            <StaffCard name="Anyone available" sub="Maximum availability" color="#9ca3af" onClick={() => { setStaffId(null); setStep("time"); }} />
            {eligibleStaff.map((s) => <StaffCard key={s.id} name={s.display_name} sub={s.title ?? s.bio ?? ""} color={s.color} onClick={() => { setStaffId(s.id); setStep("time"); }} />)}
          </div>
          {eligibleStaff.length === 0 && <p className="mt-3 text-sm text-gray-500">No single team member offers all of these. Choose "Anyone available" and we'll assign the right people.</p>}
        </div>
      )}

      {step === "time" && (
        <div>
          {!p.reschedule && <button type="button" className="mb-3 text-sm text-gray-500" onClick={() => setStep(p.staff.length > 1 ? "staff" : "services")}>← Back</button>}
          <div className="-mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 pb-2">
            {days.map((d) => {
              const iso = d.toISODate()!;
              const on = iso === date;
              return (
                <button key={iso} type="button" onClick={() => { setAutoDays(0); setDate(iso); }} className={`flex w-14 shrink-0 flex-col items-center rounded-xl border py-2 text-xs ${on ? "border-transparent text-white" : "border-gray-200 bg-white"}`} style={on ? accent : undefined}>
                  <span>{d.toFormat("ccc")}</span><span className="text-lg font-bold">{d.day}</span><span>{d.toFormat("LLL")}</span>
                </button>
              );
            })}
          </div>
          {slots === null ? <p className="py-8 text-center text-sm text-gray-500">Finding times…</p> :
            slots.length === 0 ? <p className="py-8 text-center text-sm text-gray-500">No times available on this day. Try another date.</p> : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {slots.map((s) => (
                  <button key={s.start} type="button" disabled={pending}
                    onClick={() => { if (p.reschedule) pickReschedule(s); else { setSlot(s); setStep("details"); } }}
                    className="rounded-lg border border-gray-200 bg-white py-2 text-sm font-medium hover:border-gray-400 disabled:opacity-50">
                    {DateTime.fromMillis(s.start, { zone: p.tz }).toFormat("HH:mm")}
                  </button>
                ))}
              </div>
            )}
        </div>
      )}

      {step === "details" && slot && (
        <form action={submit} className="space-y-4">
          <button type="button" className="text-sm text-gray-500" onClick={() => setStep("time")}>← Change time</button>
          <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm">
            <p className="font-semibold">{DateTime.fromMillis(slot.start, { zone: p.tz }).toFormat("cccc d LLLL, HH:mm")}</p>
            <ul className="mt-1 text-gray-600">{chosen.map((s) => <li key={s.id}>{s.name} · {money(s.price_pence)}</li>)}</ul>
            {slot.staff.length > 0 && <p className="mt-1 text-gray-600">With {slot.staff.join(" & ")}</p>}
            {p.offers?.code && <p className="mt-1 text-emerald-700">Offer {p.offers.code.toUpperCase()} will be applied when you book.</p>}
            <p className="mt-2 font-semibold">Total {money(total)}{depositGuess > 0 ? ` · deposit from ${money(depositGuess)} to secure` : ""}</p>
          </div>
          {!p.user && (
            <p className="text-sm text-gray-600">Have an account? <a href={p.loginHref} className="font-medium underline">Sign in</a> to see your bookings later.{!p.allowGuest && " An account is required to book."}</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <input name="firstName" required placeholder="First name" defaultValue={p.user?.name.split(" ")[0]} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" autoComplete="given-name" />
            <input name="lastName" placeholder="Last name" defaultValue={p.user?.name.split(" ").slice(1).join(" ")} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" autoComplete="family-name" />
            <input name="email" type="email" required placeholder="Email" defaultValue={p.user?.email} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" autoComplete="email" />
            <input name="phone" type="tel" required placeholder="Mobile number" defaultValue={p.user?.phone ?? ""} className="rounded-lg border border-gray-300 px-3 py-2 text-sm" autoComplete="tel" />
            <textarea name="notes" placeholder="Anything we should know? (optional)" className="rounded-lg border border-gray-300 px-3 py-2 text-sm sm:col-span-2" />
            {p.offers?.enabled && (
              <input name="offerCode" defaultValue={p.offers.code ?? ""} placeholder="Offer code (optional)" maxLength={24} className="rounded-lg border border-gray-300 px-3 py-2 text-sm uppercase sm:col-span-2" aria-label="Offer code" />
            )}
          </div>
          <div className="space-y-2 text-sm">
            <label className="flex items-start gap-2"><input type="checkbox" name="acceptPolicy" required className="mt-0.5" /> <span>I agree to the booking and cancellation policy{p.policy ? `: ${p.policy}` : "."}</span></label>
            <label className="flex items-start gap-2"><input type="checkbox" name="marketingEmail" className="mt-0.5" /> <span>Email me offers and news from {p.salonName}</span></label>
            <label className="flex items-start gap-2"><input type="checkbox" name="marketingSms" className="mt-0.5" /> <span>Text me offers from {p.salonName}</span></label>
          </div>
          <button type="submit" disabled={pending || (!p.allowGuest && !p.user)} className="w-full rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-60" style={accent}>
            {pending ? "Booking…" : depositGuess > 0 ? "Continue to deposit" : "Confirm booking"}
          </button>
          <p className="text-center text-xs text-gray-400">Your details are shared only with {p.salonName}.</p>
        </form>
      )}
    </div>
  );
}

function StaffCard({ name, sub, color, onClick }: { name: string; sub: string; color: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-left hover:border-gray-400">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full font-bold text-white" style={{ background: color }}>{name.slice(0, 1)}</span>
      <span><span className="block font-medium">{name}</span>{sub && <span className="block line-clamp-1 text-xs text-gray-500">{sub}</span>}</span>
    </button>
  );
}

function StickyBar({ show, label, onNext, accent }: { show: boolean; label: string; onNext: () => void; accent: string }) {
  if (!show) return null;
  return (
    <div className="sticky bottom-0 mt-4 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
      <span className="text-sm font-medium">{label}</span>
      <button type="button" onClick={onNext} className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ backgroundColor: accent }}>Continue</button>
    </div>
  );
}
