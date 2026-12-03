"use client";

import { useEffect, useState } from "react";
import { ActionForm, Submit } from "./ActionForm";
import type { ActionState } from "@/core/action";

type Svc = { id: string; name: string; category: string | null; duration: number; price_pence: number; staff_ids: string[] };
type Staff = { id: string; display_name: string };
type Cust = { id: string; name: string; email: string | null; phone: string | null };

export function NewAppointmentForm(props: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  search: (q: string) => Promise<Cust[]>;
  services: Svc[];
  staff: Staff[];
  defaults: { date: string; time: string; staffId: string | null; customer: Cust | null };
  lockStaffId: string | null;
}) {
  const { services, staff, defaults } = props;
  const firstStaff = props.lockStaffId ?? defaults.staffId ?? staff[0]?.id ?? "";
  const [rows, setRows] = useState<{ serviceId: string; staffId: string }[]>([{ serviceId: "", staffId: firstStaff }]);
  const [customer, setCustomer] = useState<Cust | null>(defaults.customer);
  const [mode, setMode] = useState<"search" | "new" | "walkin">(defaults.customer ? "search" : "search");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Cust[]>([]);
  const [repeat, setRepeat] = useState(0);

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(() => props.search(q).then(setResults), 200);
    return () => clearTimeout(t);
  }, [q, props]);

  const total = rows.reduce((s, r) => s + (services.find((x) => x.id === r.serviceId)?.price_pence ?? 0), 0);
  const mins = rows.reduce((s, r) => s + (services.find((x) => x.id === r.serviceId)?.duration ?? 0), 0);
  const byCat = new Map<string, Svc[]>();
  for (const s of services) byCat.set(s.category ?? "Other", [...(byCat.get(s.category ?? "Other") ?? []), s]);

  return (
    <ActionForm action={props.action} className="space-y-6">
      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold">Client</h2>
        <div className="mb-3 flex gap-1 rounded-lg bg-canvas p-1 text-xs font-semibold">
          {([["search", "Existing client"], ["new", "New client"], ["walkin", "Walk-in"]] as const).map(([m, l]) => (
            <button type="button" key={m} onClick={() => setMode(m)} className={`flex-1 rounded-md px-2 py-1.5 ${mode === m ? "bg-white shadow-sm" : "text-muted"}`}>{l}</button>
          ))}
        </div>
        {mode === "search" && (
          customer ? (
            <div className="flex items-center justify-between rounded-lg border border-line p-3">
              <div><p className="font-medium">{customer.name}</p><p className="text-xs text-muted">{customer.email ?? customer.phone}</p></div>
              <input type="hidden" name="customerId" value={customer.id} />
              <button type="button" className="btn-ghost btn-sm" onClick={() => setCustomer(null)}>Change</button>
            </div>
          ) : (
            <div>
              <input className="input" placeholder="Search by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              {results.length > 0 && (
                <ul className="mt-1 divide-y divide-line rounded-lg border border-line">
                  {results.map((r) => (
                    <li key={r.id}><button type="button" onClick={() => { setCustomer(r); setResults([]); }} className="w-full px-3 py-2 text-left text-sm hover:bg-canvas">
                      <span className="font-medium">{r.name}</span> <span className="text-muted">{r.email ?? r.phone}</span></button></li>
                  ))}
                </ul>
              )}
              {q.length >= 2 && results.length === 0 && <p className="mt-2 text-xs text-muted">No match. Use "New client" to add them.</p>}
            </div>
          )
        )}
        {(mode === "new" || mode === "walkin") && (
          <div className="grid gap-3 sm:grid-cols-2">
            <input className="input" name="newFirstName" placeholder="First name" required={mode === "new"} />
            <input className="input" name="newLastName" placeholder="Last name" />
            <input className="input" name="newEmail" type="email" placeholder="Email" />
            <input className="input" name="newPhone" type="tel" placeholder="Mobile" />
            {mode === "walkin" && <input type="hidden" name="walkIn" value="on" />}
            {mode === "walkin" && <p className="text-xs text-muted sm:col-span-2">Walk-ins are marked as arrived. Details are optional.</p>}
          </div>
        )}
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold">Services</h2>
        <div className="space-y-2">
          {rows.map((r, i) => {
            const svc = services.find((s) => s.id === r.serviceId);
            const eligible = staff.filter((s) => !svc || svc.staff_ids.includes(s.id)).filter((s) => !props.lockStaffId || s.id === props.lockStaffId);
            return (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_200px_auto]">
                <select name="serviceId" className="input" value={r.serviceId} required
                  onChange={(e) => {
                    const id = e.target.value; const sv = services.find((s) => s.id === id);
                    setRows(rows.map((x, j) => j === i ? { serviceId: id, staffId: sv && !sv.staff_ids.includes(x.staffId) ? (sv.staff_ids.find((sid) => !props.lockStaffId || sid === props.lockStaffId) ?? x.staffId) : x.staffId } : x));
                  }}>
                  <option value="">Choose a service…</option>
                  {[...byCat.entries()].map(([cat, list]) => (
                    <optgroup key={cat} label={cat}>
                      {list.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.duration}m · £{(s.price_pence / 100).toFixed(2)}</option>)}
                    </optgroup>
                  ))}
                </select>
                <select name="staffId" className="input" value={r.staffId} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, staffId: e.target.value } : x))}>
                  {eligible.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
                </select>
                {rows.length > 1 ? <button type="button" className="btn-ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove service">✕</button> : <span />}
              </div>
            );
          })}
        </div>
        <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => setRows([...rows, { serviceId: "", staffId: rows[rows.length - 1].staffId }])}>+ Add another service</button>
        <p className="mt-3 text-sm text-muted">Total {mins ? `${mins} min · ` : ""}<span className="font-semibold text-ink">£{(total / 100).toFixed(2)}</span>. Services run back to back.</p>
      </section>

      <section className="card grid gap-3 p-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="date">Date</label><input id="date" type="date" name="date" defaultValue={defaults.date} className="input" required /></div>
        <div><label className="label" htmlFor="time">Start time</label><input id="time" type="time" name="time" step={300} defaultValue={defaults.time} className="input" required /></div>
        <div>
          <label className="label" htmlFor="repeatEvery">Repeat</label>
          <select id="repeatEvery" name="repeatEvery" className="input" value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
            <option value={0}>Doesn't repeat</option><option value={1}>Every week</option><option value={2}>Every 2 weeks</option>
            <option value={3}>Every 3 weeks</option><option value={4}>Every 4 weeks</option><option value={6}>Every 6 weeks</option><option value={8}>Every 8 weeks</option>
          </select>
        </div>
        {repeat > 0 && <div><label className="label" htmlFor="repeatCount">Number of appointments</label><input id="repeatCount" type="number" name="repeatCount" min={2} max={26} defaultValue={6} className="input" /></div>}
        <div className="sm:col-span-2"><label className="label" htmlFor="notes">Internal notes</label><textarea id="notes" name="notes" className="input min-h-16" placeholder="Visible to the team only" /></div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="notify" defaultChecked className="accent-[#0e6b6b]" /> Send the client a confirmation and reminder</label>
      </section>
      <Submit pendingText="Booking…">Book appointment</Submit>
    </ActionForm>
  );
}
