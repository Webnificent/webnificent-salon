import { DateTime } from "luxon";
import { Card, PageHeader, Stat } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { money } from "@/salon/time";

export const metadata = { title: "Reports" };

function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[140px_1fr_80px] items-center gap-2 text-sm">
          <span className="truncate">{r.label}</span>
          <span className="h-2.5 rounded-full bg-canvas"><span className="block h-2.5 rounded-full bg-brand" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="text-right tabular-nums">{money(r.value)}</span>
        </li>
      ))}
      {rows.length === 0 && <li className="text-sm text-muted">No data in this period.</li>}
    </ul>
  );
}

export default async function Reports({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  assertCan(ctx.role, "reports.view");
  const tz = ctx.salon.timezone;
  const now = DateTime.now().setZone(tz);
  const from = DateTime.fromISO(sp.from ?? now.minus({ days: 29 }).toISODate()!, { zone: tz }).startOf("day");
  const to = DateTime.fromISO(sp.to ?? now.toISODate()!, { zone: tz }).endOf("day");
  const r = [from.toJSDate(), to.toJSDate()];
  const d = await ctx.db(async (db) => ({
    totals: await db.one<{ appts: number; completed: number; cancelled: number; no_show: number; online: number; services_value: number; avg_spend: number; new_clients: number; returning: number }>(
      `WITH a AS (SELECT * FROM appointments WHERE starts_at BETWEEN $1 AND $2)
       SELECT count(*)::int AS appts, count(*) FILTER (WHERE status='completed')::int AS completed, count(*) FILTER (WHERE status='cancelled')::int AS cancelled,
              count(*) FILTER (WHERE status='no_show')::int AS no_show, count(*) FILTER (WHERE source='online')::int AS online,
              COALESCE(SUM(total_pence - discount_pence) FILTER (WHERE status='completed'),0)::int AS services_value,
              COALESCE(AVG(total_pence - discount_pence) FILTER (WHERE status='completed'),0)::int AS avg_spend,
              count(DISTINCT customer_id) FILTER (WHERE status='completed' AND NOT EXISTS (SELECT 1 FROM appointments p WHERE p.customer_id = a.customer_id AND p.status='completed' AND p.starts_at < a.starts_at))::int AS new_clients,
              count(DISTINCT customer_id) FILTER (WHERE status='completed' AND EXISTS (SELECT 1 FROM appointments p WHERE p.customer_id = a.customer_id AND p.status='completed' AND p.starts_at < a.starts_at))::int AS returning
         FROM a`, r),
    takings: await db.one<{ net: number; refunds: number; tips: number }>(
      `SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount_pence ELSE amount_pence END),0)::int AS net,
              COALESCE(SUM(amount_pence) FILTER (WHERE kind='refund'),0)::int AS refunds, COALESCE(SUM(tip_pence),0)::int AS tips
         FROM payments WHERE status='succeeded' AND created_at BETWEEN $1 AND $2`, r),
    byStaff: await db.query<{ label: string; value: number; minutes: number }>(
      `SELECT s.display_name AS label, SUM(i.price_pence)::int AS value, SUM(i.active_min + i.finish_min)::int AS minutes
         FROM appointment_items i JOIN appointments a ON a.id = i.appointment_id JOIN staff s ON s.id = i.staff_id
        WHERE a.status='completed' AND a.starts_at BETWEEN $1 AND $2 GROUP BY s.display_name ORDER BY 2 DESC`, r),
    byService: await db.query<{ label: string; value: number }>(
      `SELECT i.service_name AS label, SUM(i.price_pence)::int AS value FROM appointment_items i JOIN appointments a ON a.id = i.appointment_id
        WHERE a.status='completed' AND a.starts_at BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 12`, r),
    byDay: await db.query<{ label: string; value: number }>(
      `SELECT to_char(created_at AT TIME ZONE $3, 'Dy DD Mon') AS label, SUM(CASE WHEN kind='refund' THEN -amount_pence ELSE amount_pence END)::int AS value
         FROM payments WHERE status='succeeded' AND created_at BETWEEN $1 AND $2 GROUP BY 1, date_trunc('day', created_at AT TIME ZONE $3) ORDER BY date_trunc('day', created_at AT TIME ZONE $3)`, [...r, tz]),
    vat: await db.query<{ rate: number; gross: number; vat: number }>(
      `SELECT i.vat_rate_bp AS rate, SUM(i.price_pence)::int AS gross, ROUND(SUM(i.price_pence * i.vat_rate_bp::numeric / (10000 + i.vat_rate_bp)))::int AS vat
         FROM appointment_items i JOIN appointments a ON a.id = i.appointment_id WHERE a.status='completed' AND a.starts_at BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, r),
    capacity: await db.query<{ staff_id: string; weekday: number; minutes: number }>(
      `SELECT staff_id, weekday, SUM(EXTRACT(EPOCH FROM (ends - starts)) / 60)::int AS minutes FROM staff_hours GROUP BY 1, 2`),
  }));
  // utilisation = booked staff minutes / scheduled minutes in the period
  let scheduled = 0;
  for (let day = from; day <= to; day = day.plus({ days: 1 })) scheduled += d.capacity.filter((c) => c.weekday === day.weekday).reduce((a, c) => a + c.minutes, 0);
  const booked = d.byStaff.reduce((a, s) => a + s.minutes, 0);
  const t = d.totals;
  const q = `from=${from.toISODate()}&to=${to.toISODate()}`;
  return (
    <div className="space-y-4">
      <PageHeader title="Reports" subtitle={`${from.toFormat("d LLL yyyy")} – ${to.toFormat("d LLL yyyy")}`}
        actions={<form className="flex flex-wrap gap-2">
          <input type="date" name="from" defaultValue={from.toISODate()!} className="input w-auto" aria-label="From" />
          <input type="date" name="to" defaultValue={to.toISODate()!} className="input w-auto" aria-label="To" />
          <button className="btn-secondary">Update</button>
        </form>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Net takings" value={money(d.takings.net)} sub={`${money(d.takings.refunds)} refunded · ${money(d.takings.tips)} tips`} />
        <Stat label="Completed appointments" value={t.completed} sub={`${t.appts} booked · ${t.online} online`} />
        <Stat label="Average spend" value={money(t.avg_spend)} sub={`${t.new_clients} new · ${t.returning} returning clients`} />
        <Stat label="Cancellations / no-shows" value={`${t.appts ? Math.round((t.cancelled / t.appts) * 100) : 0}% / ${t.appts ? Math.round((t.no_show / t.appts) * 100) : 0}%`} sub={`Utilisation ${scheduled ? Math.round((booked / scheduled) * 100) : 0}%`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Takings by day"><Bars rows={d.byDay} /></Card>
        <Card title="Service sales by team member"><Bars rows={d.byStaff} /></Card>
        <Card title="Top services"><Bars rows={d.byService} /></Card>
        <Card title="VAT summary (completed services)">
          <table className="dtable"><thead><tr><th>Rate</th><th className="text-right">Gross</th><th className="text-right">VAT</th><th className="text-right">Net</th></tr></thead>
            <tbody>{d.vat.map((v) => <tr key={v.rate}><td>{v.rate / 100}%</td><td className="text-right">{money(v.gross)}</td><td className="text-right">{money(v.vat)}</td><td className="text-right">{money(v.gross - v.vat)}</td></tr>)}</tbody></table>
          <p className="mt-2 text-xs text-muted">Prices are treated as VAT-inclusive. Check figures with your accountant.</p>
        </Card>
      </div>
      <Card title="Export">
        <div className="flex flex-wrap gap-2">
          <a className="btn-secondary" href={`/app/export/appointments?${q}`}>Appointments (CSV)</a>
          <a className="btn-secondary" href={`/app/export/payments?${q}`}>Payments (CSV)</a>
          {ctx.can("customers.export") && <a className="btn-secondary" href="/app/export/customers">Clients (CSV)</a>}
        </div>
        <p className="mt-2 text-xs text-muted">CSV files open in Excel, Numbers and Google Sheets.</p>
      </Card>
    </div>
  );
}
