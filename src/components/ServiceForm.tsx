"use client";

import { useState } from "react";
import { ActionForm, Submit } from "./ActionForm";
import type { ActionState } from "@/core/action";

export type ServiceValues = {
  id?: string; name?: string; description?: string | null; category_id?: string | null; active_min?: number; processing_min?: number; finish_min?: number;
  buffer_min?: number; price_pence?: number; price_from?: boolean; vat_rate_bp?: number; deposit_type?: string; deposit_value?: number;
  online_bookable?: boolean; new_clients_only?: boolean; patch_test_required?: boolean; active?: boolean; staff_ids?: string[];
};

export function ServiceForm({ action, s, categories, staff }: {
  action: (st: ActionState, f: FormData) => Promise<ActionState>; s: ServiceValues;
  categories: { id: string; name: string }[]; staff: { id: string; display_name: string }[];
}) {
  const [proc, setProc] = useState((s.processing_min ?? 0) > 0);
  const [dep, setDep] = useState(s.deposit_type ?? "none");
  const total = (s.active_min ?? 0) + (s.processing_min ?? 0) + (s.finish_min ?? 0);
  return (
    <ActionForm action={action} className="space-y-5">
      {s.id && <input type="hidden" name="id" value={s.id} />}
      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="name">Service name</label><input id="name" name="name" className="input" defaultValue={s.name} required /></div>
        <div><label className="label" htmlFor="category_id">Category</label>
          <select id="category_id" name="category_id" className="input" defaultValue={s.category_id ?? ""}>
            <option value="">No category</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="label" htmlFor="price">Price (£)</label><input id="price" name="price" className="input" inputMode="decimal" defaultValue={s.price_pence != null ? (s.price_pence / 100).toFixed(2) : ""} required /></div>
          <div><label className="label" htmlFor="vat_rate">VAT %</label><input id="vat_rate" name="vat_rate" className="input" inputMode="decimal" defaultValue={((s.vat_rate_bp ?? 2000) / 100).toString()} /></div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="price_from" defaultChecked={s.price_from} className="accent-[#0e6b6b]" /> Show as "from" price</label>
        <div className="sm:col-span-2"><label className="label" htmlFor="description">Description</label><textarea id="description" name="description" className="input min-h-16" defaultValue={s.description ?? ""} placeholder="Shown on your booking page" /></div>
      </section>

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold">Timing</h2>
        <label className="mb-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={proc} onChange={(e) => setProc(e.target.checked)} className="accent-[#0e6b6b]" /> Has processing time (e.g. colour developing). The stylist is free for other clients during it.</label>
        <div className="grid gap-3 sm:grid-cols-4">
          <div><label className="label" htmlFor="active_min">{proc ? "Application (min)" : "Duration (min)"}</label><input id="active_min" type="number" name="active_min" min={5} step={5} className="input" defaultValue={s.active_min ?? 30} required /></div>
          {proc ? (<>
            <div><label className="label" htmlFor="processing_min">Processing (min)</label><input id="processing_min" type="number" name="processing_min" min={0} step={5} className="input" defaultValue={s.processing_min ?? 30} /></div>
            <div><label className="label" htmlFor="finish_min">Finish (min)</label><input id="finish_min" type="number" name="finish_min" min={0} step={5} className="input" defaultValue={s.finish_min ?? 30} /></div>
          </>) : (<><input type="hidden" name="processing_min" value="0" /><input type="hidden" name="finish_min" value="0" /></>)}
          <div><label className="label" htmlFor="buffer_min">Clean-up after (min)</label><input id="buffer_min" type="number" name="buffer_min" min={0} step={5} className="input" defaultValue={s.buffer_min ?? 0} /></div>
        </div>
        {s.id && <p className="mt-2 text-xs text-muted">Client time currently {total} minutes.</p>}
      </section>

      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <h2 className="text-sm font-semibold sm:col-span-2">Online booking & deposits</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="online_bookable" defaultChecked={s.online_bookable ?? true} className="accent-[#0e6b6b]" /> Clients can book this online</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="new_clients_only" defaultChecked={s.new_clients_only} className="accent-[#0e6b6b]" /> New clients only</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="patch_test_required" defaultChecked={s.patch_test_required} className="accent-[#0e6b6b]" /> Patch test required</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={s.active ?? true} className="accent-[#0e6b6b]" /> Active</label>
        <div><label className="label" htmlFor="deposit_type">Deposit</label>
          <select id="deposit_type" name="deposit_type" className="input" value={dep} onChange={(e) => setDep(e.target.value)}>
            <option value="none">No deposit</option><option value="fixed">Fixed amount</option><option value="percent">Percentage</option><option value="full">Full payment upfront</option>
          </select></div>
        {(dep === "fixed" || dep === "percent") && (
          <div><label className="label" htmlFor="deposit_value">{dep === "fixed" ? "Deposit (£)" : "Deposit (%)"}</label>
            <input id="deposit_value" name="deposit_value" className="input" inputMode="decimal"
              defaultValue={dep === "fixed" ? ((s.deposit_type === "fixed" ? s.deposit_value ?? 0 : 0) / 100).toFixed(2) : s.deposit_type === "percent" ? s.deposit_value : 20} /></div>
        )}
      </section>

      <section className="card p-5">
        <h2 className="mb-3 text-sm font-semibold">Who performs this service</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {staff.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="staff" value={m.id} defaultChecked={s.staff_ids ? s.staff_ids.includes(m.id) : true} className="accent-[#0e6b6b]" /> {m.display_name}</label>
          ))}
        </div>
      </section>
      <Submit>Save service</Submit>
    </ActionForm>
  );
}
