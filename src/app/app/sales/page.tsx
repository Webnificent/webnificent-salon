import Link from "next/link";
import { DateTime } from "luxon";
import { Card, PageHeader, Stat } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { KIND_LABEL, METHOD_LABEL } from "@/salon/payments";
import { fmtTime, money } from "@/salon/time";

export const metadata = { title: "Sales" };

export default async function Sales({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  assertCan(ctx.role, "payments.take");
  const tz = ctx.salon.timezone;
  const day = DateTime.fromISO(sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : DateTime.now().setZone(tz).toISODate()!, { zone: tz });
  const range = [day.startOf("day").toJSDate(), day.endOf("day").toJSDate()];
  const d = await ctx.db(async (db) => ({
    payments: await db.query<{ id: string; created_at: Date; kind: string; method: string; amount_pence: number; tip_pence: number; status: string; appointment_id: string | null; client: string | null; ref: string | null }>(
      `SELECT p.id, p.created_at, p.kind, p.method, p.amount_pence, p.tip_pence, p.status, p.appointment_id, a.ref,
              NULLIF(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),'') AS client
         FROM payments p LEFT JOIN appointments a ON a.id = p.appointment_id LEFT JOIN customers c ON c.id = p.customer_id
        WHERE p.created_at BETWEEN $1 AND $2 ORDER BY p.created_at`, range),
    outstanding: await db.query<{ id: string; starts_at: Date; client: string | null; due: number }>(
      `SELECT a.id, a.starts_at, NULLIF(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),'') AS client,
              (a.total_pence - a.discount_pence - COALESCE((SELECT SUM(CASE WHEN kind='refund' THEN -amount_pence ELSE amount_pence END) FROM payments p
                 WHERE p.appointment_id = a.id AND p.status = 'succeeded' AND p.kind IN ('deposit','payment','refund')),0))::int AS due
         FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id
        WHERE a.status IN ('completed','arrived','in_progress') AND a.starts_at < now() ORDER BY a.starts_at DESC LIMIT 200`),
  }));
  const ok = d.payments.filter((p) => p.status === "succeeded");
  const byMethod = new Map<string, number>();
  for (const p of ok) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + (p.kind === "refund" ? -p.amount_pence : p.amount_pence));
  const net = [...byMethod.values()].reduce((a, b) => a + b, 0);
  const tips = ok.reduce((a, p) => a + p.tip_pence, 0);
  const owed = d.outstanding.filter((o) => o.due > 0);
  return (
    <div className="space-y-4">
      <PageHeader title="Sales" subtitle="Payments and end-of-day reconciliation"
        actions={<form className="flex gap-2"><input type="date" name="date" defaultValue={day.toISODate()!} className="input w-auto" aria-label="Date" /><button className="btn-secondary">Go</button></form>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Net takings" value={money(net)} sub={day.toFormat("ccc d LLL")} />
        {["cash", "card_terminal", "card_online"].map((m) => <Stat key={m} label={METHOD_LABEL[m]} value={money(byMethod.get(m) ?? 0)} />)}
      </div>
      <Card title="End of day" actions={<span className="text-xs text-muted">Tips {money(tips)}</span>}>
        <p className="mb-3 text-sm text-muted">Count your cash drawer and card terminal batch against these totals.</p>
        <table className="dtable">
          <thead><tr><th>Time</th><th>Client</th><th>Type</th><th>Method</th><th className="text-right">Amount</th></tr></thead>
          <tbody>
            {d.payments.length === 0 && <tr><td colSpan={5} className="text-muted">No payments on this day.</td></tr>}
            {d.payments.map((p) => (
              <tr key={p.id} className={p.status !== "succeeded" ? "opacity-50" : ""}>
                <td>{fmtTime(p.created_at, tz)}</td>
                <td>{p.appointment_id ? <Link href={`/app/appointments/${p.appointment_id}`} className="link">{p.client ?? p.ref}</Link> : p.client}</td>
                <td>{KIND_LABEL[p.kind]}{p.status !== "succeeded" ? ` (${p.status})` : ""}</td><td>{METHOD_LABEL[p.method]}</td>
                <td className="text-right">{p.kind === "refund" ? "−" : ""}{money(p.amount_pence)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title={`Outstanding balances (${owed.length})`}>
        {owed.length === 0 ? <p className="text-sm text-muted">Nothing outstanding.</p> : (
          <ul className="divide-y divide-line text-sm">{owed.map((o) => (
            <li key={o.id}><Link href={`/app/appointments/${o.id}`} className="flex justify-between py-2 hover:bg-canvas"><span>{o.client ?? "Walk-in"} · {DateTime.fromJSDate(o.starts_at, { zone: tz }).toFormat("d LLL")}</span><span className="font-medium text-red-700">{money(o.due)}</span></Link></li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}
