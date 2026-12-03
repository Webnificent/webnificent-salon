import Link from "next/link";
import { DateTime } from "luxon";
import { Badge, Card, PageHeader, Stat, STATUS_TONE } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { STATUS_LABEL, type Status } from "@/salon/appointments";
import { fmtTime, money } from "@/salon/time";
import { appUrl } from "@/salon/notifications";

export const metadata = { title: "Dashboard" };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  const tz = ctx.salon.timezone;
  const now = DateTime.now().setZone(tz);
  const dayStart = now.startOf("day").toJSDate();
  const dayEnd = now.endOf("day").toJSDate();
  const weekStart = now.startOf("week").toJSDate();
  const monthStart = now.startOf("month").toJSDate();
  const onlyOwn = !ctx.can("reports.view") && ctx.staffId ? ctx.staffId : null;

  const d = await ctx.db(async (db) => {
    const today = await db.query<{ id: string; starts_at: Date; status: Status; customer: string | null; services: string; staff: string }>(
      `SELECT a.id, a.starts_at, a.status, NULLIF(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),'') AS customer,
              string_agg(i.service_name, ', ' ORDER BY i.sort) AS services, string_agg(DISTINCT s.display_name, ', ') AS staff
         FROM appointments a JOIN appointment_items i ON i.appointment_id = a.id JOIN staff s ON s.id = i.staff_id
         LEFT JOIN customers c ON c.id = a.customer_id
        WHERE a.starts_at BETWEEN $1 AND $2 AND a.status <> 'cancelled' AND ($3::uuid IS NULL OR i.staff_id = $3)
        GROUP BY a.id, c.first_name, c.last_name ORDER BY a.starts_at`, [dayStart, dayEnd, onlyOwn]);
    const stats = await db.one<{ week_rev: number; month_rev: number; today_expected: number; new_clients: number; online_week: number; no_shows: number; total_30: number; outstanding_deposits: number }>(
      `SELECT
         COALESCE((SELECT SUM(CASE WHEN kind='refund' THEN -amount_pence ELSE amount_pence END) FROM payments WHERE status='succeeded' AND created_at >= $1),0)::int AS week_rev,
         COALESCE((SELECT SUM(CASE WHEN kind='refund' THEN -amount_pence ELSE amount_pence END) FROM payments WHERE status='succeeded' AND created_at >= $2),0)::int AS month_rev,
         COALESCE((SELECT SUM(total_pence - discount_pence) FROM appointments WHERE starts_at BETWEEN $3 AND $4 AND status NOT IN ('cancelled','no_show')),0)::int AS today_expected,
         (SELECT count(*) FROM customers WHERE created_at >= $2)::int AS new_clients,
         (SELECT count(*) FROM appointments WHERE source='online' AND created_at >= $1)::int AS online_week,
         (SELECT count(*) FROM appointments WHERE status='no_show' AND starts_at > now() - interval '30 days')::int AS no_shows,
         (SELECT count(*) FROM appointments WHERE status IN ('completed','no_show') AND starts_at > now() - interval '30 days')::int AS total_30,
         (SELECT count(*) FROM appointments WHERE status='pending_payment')::int AS outstanding_deposits`,
      [weekStart, monthStart, dayStart, dayEnd]);
    const setup = await db.one<{ services: number; staff_hours: number; bookings: number; staff: number }>(
      `SELECT (SELECT count(*) FROM services WHERE active)::int AS services, (SELECT count(*) FROM staff_hours)::int AS staff_hours,
              (SELECT count(*) FROM appointments)::int AS bookings, (SELECT count(*) FROM staff WHERE active)::int AS staff`);
    const requests = ctx.can("staff.manage") ? await db.query<{ id: string; name: string; starts_at: Date; ends_at: Date }>(
      `SELECT t.id, s.display_name AS name, t.starts_at, t.ends_at FROM staff_time_off t JOIN staff s ON s.id = t.staff_id WHERE t.status = 'requested' ORDER BY t.starts_at`) : [];
    return { today, stats, setup, requests };
  });

  const bookingUrl = `${appUrl()}/${ctx.salon.slug}`;
  const steps = [
    { done: d.setup.services > 0, label: "Add your services and prices", href: "/app/services" },
    { done: d.setup.staff_hours > 0, label: "Set your team's working hours", href: "/app/staff" },
    { done: !!ctx.salon.logo_url || ctx.salon.brand_color !== "#7c3aed", label: "Brand your booking page", href: "/app/booking-site" },
    { done: d.setup.bookings > 0, label: "Take your first booking", href: "/app/appointments/new" },
  ];
  const noShowRate = d.stats.total_30 ? Math.round((d.stats.no_shows / d.stats.total_30) * 100) : 0;

  return (
    <div>
      <PageHeader title={`Good ${now.hour < 12 ? "morning" : now.hour < 18 ? "afternoon" : "evening"}, ${ctx.user.name.split(" ")[0]}`}
        subtitle={now.toFormat("cccc d LLLL")}
        actions={<><Link href="/app/appointments/new" className="btn-primary">+ New appointment</Link><Link href="/app/diary" className="btn-secondary">Open diary</Link></>} />

      {(sp.welcome || steps.some((s) => !s.done)) && ctx.can("settings.manage") && (
        <Card title="Get set up" className="mb-6">
          <ol className="grid gap-2 sm:grid-cols-2">
            {steps.map((s, i) => (
              <li key={i}><Link href={s.href} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm hover:bg-canvas">
                <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${s.done ? "bg-emerald-500 text-white" : "bg-canvas text-muted"}`}>{s.done ? "✓" : i + 1}</span>
                <span className={s.done ? "text-muted line-through" : ""}>{s.label}</span></Link></li>
            ))}
          </ol>
          <div className="mt-4 rounded-lg bg-brand-soft p-3 text-sm">
            Your booking page is live at <a href={bookingUrl} target="_blank" className="link break-all">{bookingUrl}</a>. Share it on Instagram, Google and your website.
          </div>
        </Card>
      )}

      {ctx.can("reports.view") && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Today's bookings value" value={money(d.stats.today_expected)} sub={`${d.today.length} appointments`} />
          <Stat label="Takings this week" value={money(d.stats.week_rev)} sub={`${money(d.stats.month_rev)} this month`} />
          <Stat label="Online bookings" value={d.stats.online_week} sub="this week, zero commission" />
          <Stat label="No-show rate" value={`${noShowRate}%`} sub={`${d.stats.new_clients} new clients this month`} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={onlyOwn ? "Your appointments today" : "Today"} className="lg:col-span-2"
          actions={<Link href="/app/diary" className="text-xs link">Diary →</Link>}>
          {d.today.length === 0 ? <p className="text-sm text-muted">Nothing booked today.</p> : (
            <ul className="divide-y divide-line">
              {d.today.map((a) => (
                <li key={a.id}><Link href={`/app/appointments/${a.id}`} className="flex flex-wrap items-center gap-3 py-2.5 text-sm hover:bg-canvas">
                  <span className="w-12 font-mono text-xs">{fmtTime(a.starts_at, tz)}</span>
                  <span className="font-medium">{a.customer ?? "Walk-in"}</span>
                  <span className="text-muted">{a.services} · {a.staff}</span>
                  <span className="ml-auto"><Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge></span>
                </Link></li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-4">
          {d.stats.outstanding_deposits > 0 && (
            <Card title="Awaiting deposits"><p className="text-sm">{d.stats.outstanding_deposits} online booking{d.stats.outstanding_deposits > 1 ? "s are" : " is"} held for 30 minutes while the client pays.</p></Card>
          )}
          {d.requests.length > 0 && (
            <Card title="Holiday requests">
              <ul className="space-y-2 text-sm">{d.requests.map((r) => (
                <li key={r.id}><Link href="/app/staff" className="link">{r.name}</Link>: {DateTime.fromJSDate(r.starts_at, { zone: tz }).toFormat("d LLL")} – {DateTime.fromJSDate(r.ends_at, { zone: tz }).toFormat("d LLL")}</li>
              ))}</ul>
            </Card>
          )}
          <Card title="Plan">
            <p className="text-sm"><span className="font-semibold">{ctx.plan.name}</span> · {ctx.salon.subscription_status === "trialing" ? "Free trial" : ctx.salon.subscription_status}</p>
            <p className="mt-1 text-xs text-muted">{d.setup.staff}/{ctx.plan.max_staff ?? "∞"} team members · {ctx.salon.sms_credits} SMS credits</p>
            {ctx.can("billing.manage") && <Link href="/app/billing" className="link mt-2 inline-block text-sm">Manage plan</Link>}
          </Card>
        </div>
      </div>
    </div>
  );
}
