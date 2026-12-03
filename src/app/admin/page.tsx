import Link from "next/link";
import { Badge, Card, PageHeader, Stat } from "@/components/ui";
import { system } from "@/core/db";
import { fmtDate, money } from "@/salon/time";

export const metadata = { title: "Admin" };

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const [stats] = await system.query<{ salons: number; active: number; trialing: number; past_due: number; mrr: number; bookings30: number; online30: number; sms30: number; email30: number; failed30: number }>(
    `SELECT count(*)::int AS salons, count(*) FILTER (WHERE subscription_status='active')::int AS active, count(*) FILTER (WHERE subscription_status='trialing')::int AS trialing,
            count(*) FILTER (WHERE subscription_status IN ('past_due','suspended'))::int AS past_due,
            COALESCE(SUM(p.price_pence) FILTER (WHERE subscription_status='active'),0)::int AS mrr,
            (SELECT count(*) FROM appointments WHERE created_at > now() - interval '30 days')::int AS bookings30,
            (SELECT count(*) FROM appointments WHERE source='online' AND created_at > now() - interval '30 days')::int AS online30,
            (SELECT count(*) FROM notifications WHERE channel='sms' AND status='sent' AND sent_at > now() - interval '30 days')::int AS sms30,
            (SELECT count(*) FROM notifications WHERE channel='email' AND status='sent' AND sent_at > now() - interval '30 days')::int AS email30,
            (SELECT count(*) FROM notifications WHERE status='failed' AND created_at > now() - interval '30 days')::int AS failed30
       FROM salons s JOIN plans p ON p.code = s.plan_code`);
  const salons = await system.query<{ id: string; name: string; slug: string; plan_code: string; subscription_status: string; trial_ends_at: Date | null; created_at: Date; staff: number; appts30: number; owner: string | null }>(
    `SELECT s.id, s.name, s.slug, s.plan_code, s.subscription_status, s.trial_ends_at, s.created_at,
            (SELECT count(*) FROM staff WHERE salon_id = s.id AND active)::int AS staff,
            (SELECT count(*) FROM appointments WHERE salon_id = s.id AND created_at > now() - interval '30 days')::int AS appts30,
            (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.salon_id = s.id AND m.role = 'owner' ORDER BY m.created_at LIMIT 1) AS owner
       FROM salons s
      WHERE ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR s.slug ILIKE '%' || $1 || '%' OR EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.salon_id = s.id AND u.email ILIKE '%' || $1 || '%'))
        AND ($2 = '' OR s.subscription_status = $2)
      ORDER BY s.created_at DESC LIMIT 200`, [q, sp.status ?? ""]);
  return (
    <div className="space-y-4">
      <PageHeader title="Webnificent platform" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Salons" value={stats.salons} sub={`${stats.active} paying · ${stats.trialing} trial`} />
        <Stat label="MRR" value={money(stats.mrr)} sub="active subscriptions" />
        <Stat label="Bookings (30d)" value={stats.bookings30} sub={`${stats.online30} online`} />
        <Stat label="Messages (30d)" value={stats.email30 + stats.sms30} sub={`${stats.sms30} SMS · ${stats.failed30} failed`} />
        <Stat label="Attention" value={stats.past_due} sub="past due or suspended" />
      </div>
      <Card>
        <form className="mb-3 flex flex-wrap gap-2">
          <input name="q" defaultValue={q} className="input max-w-xs" placeholder="Search salon, slug or email" />
          <select name="status" defaultValue={sp.status ?? ""} className="input w-auto"><option value="">All statuses</option>{["trialing", "active", "past_due", "cancelled", "suspended"].map((s) => <option key={s}>{s}</option>)}</select>
          <button className="btn-secondary">Filter</button>
        </form>
        <div className="overflow-x-auto"><table className="dtable">
          <thead><tr><th>Salon</th><th>Owner</th><th>Plan</th><th>Status</th><th>Staff</th><th>Bookings 30d</th><th>Joined</th></tr></thead>
          <tbody>{salons.map((s) => (
            <tr key={s.id}>
              <td><Link href={`/admin/salons/${s.id}`} className="link">{s.name}</Link><div className="text-xs text-muted">/{s.slug}</div></td>
              <td className="text-muted">{s.owner}</td>
              <td>{s.plan_code}</td>
              <td><Badge tone={s.subscription_status === "active" ? "green" : s.subscription_status === "trialing" ? "blue" : "red"}>{s.subscription_status}</Badge>
                {s.subscription_status === "trialing" && s.trial_ends_at && <div className="text-xs text-muted">ends {fmtDate(s.trial_ends_at, "Europe/London")}</div>}</td>
              <td>{s.staff}</td><td>{s.appts30}</td><td className="text-muted">{fmtDate(s.created_at, "Europe/London")}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>
    </div>
  );
}
