import { notFound } from "next/navigation";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, PageHeader, Stat } from "@/components/ui";
import { system } from "@/core/db";
import { FEATURES, resolveFeatures, type Feature } from "@/core/features";
import { fmtDate, fmtDateTime, money } from "@/salon/time";
import { adminUpdateSalonAction } from "../../actions";

export const metadata = { title: "Salon · Admin" };

export default async function AdminSalon({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const s = await system.maybe<{ id: string; name: string; slug: string; email: string | null; phone: string | null; plan_code: string; subscription_status: string; trial_ends_at: Date | null; current_period_end: Date | null; sms_credits: number; created_at: Date; stripe_customer_id: string | null }>(
    `SELECT * FROM salons WHERE id = $1`, [id]);
  if (!s) notFound();
  const [plans, overrides, members, usage, log] = await Promise.all([
    system.query<{ code: string; name: string; features: string[] }>(`SELECT code, name, features FROM plans ORDER BY sort`),
    system.query<{ feature: string; enabled: boolean }>(`SELECT feature, enabled FROM salon_feature_overrides WHERE salon_id = $1`, [id]),
    system.query<{ name: string; email: string; role: string; last_login_at: Date | null; mfa_enabled: boolean }>(
      `SELECT u.name, u.email, m.role, u.last_login_at, u.mfa_enabled FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.salon_id = $1 ORDER BY m.created_at`, [id]),
    system.one<{ customers: number; appts: number; online: number; revenue: number; staff: number }>(
      `SELECT (SELECT count(*) FROM customers WHERE salon_id = $1)::int AS customers, (SELECT count(*) FROM appointments WHERE salon_id = $1)::int AS appts,
              (SELECT count(*) FROM appointments WHERE salon_id = $1 AND source = 'online')::int AS online,
              (SELECT COALESCE(SUM(amount_pence),0) FROM payments WHERE salon_id = $1 AND status = 'succeeded' AND kind <> 'refund')::int AS revenue,
              (SELECT count(*) FROM staff WHERE salon_id = $1 AND active)::int AS staff`, [id]),
    system.query<{ action: string; created_at: Date; email: string | null }>(
      `SELECT l.action, l.created_at, u.email FROM audit_log l LEFT JOIN users u ON u.id = l.actor_user_id WHERE l.salon_id = $1 ORDER BY l.created_at DESC LIMIT 30`, [id]),
  ]);
  const plan = plans.find((p) => p.code === s.plan_code)!;
  const effective = resolveFeatures(plan.features, overrides);
  return (
    <div className="space-y-4">
      <PageHeader title={s.name} subtitle={<>/{s.slug} · joined {fmtDate(s.created_at, "Europe/London")} · <Badge tone={s.subscription_status === "active" ? "green" : "amber"}>{s.subscription_status}</Badge></>}
        actions={<a href={`/${s.slug}`} target="_blank" className="btn-secondary">Booking page ↗</a>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Clients" value={usage.customers} /><Stat label="Appointments" value={usage.appts} sub={`${usage.online} online`} />
        <Stat label="Payments processed" value={money(usage.revenue)} /><Stat label="Active staff" value={usage.staff} /><Stat label="SMS credits" value={s.sms_credits} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Subscription">
          <div className="space-y-3">
            <ActionForm action={adminUpdateSalonAction} className="flex gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="plan" />
              <select name="plan" defaultValue={s.plan_code} className="input">{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select><Submit className="btn-secondary">Set plan</Submit></ActionForm>
            <ActionForm action={adminUpdateSalonAction} className="flex gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="status" />
              <select name="status" defaultValue={s.subscription_status} className="input">{["trialing", "active", "past_due", "cancelled", "suspended"].map((x) => <option key={x}>{x}</option>)}</select><Submit className="btn-secondary">Set status</Submit></ActionForm>
            <ActionForm action={adminUpdateSalonAction} className="flex gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="trial" />
              <input name="days" type="number" defaultValue={14} className="input" aria-label="Days" /><Submit className="btn-secondary">Extend trial</Submit></ActionForm>
            <ActionForm action={adminUpdateSalonAction} className="flex gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="sms" />
              <input name="credits" type="number" defaultValue={100} className="input" aria-label="Credits" /><Submit className="btn-secondary">Add SMS credits</Submit></ActionForm>
            <p className="text-xs text-muted">Trial ends {s.trial_ends_at ? fmtDate(s.trial_ends_at, "Europe/London") : "—"} · period ends {s.current_period_end ? fmtDate(s.current_period_end, "Europe/London") : "—"} · Stripe {s.stripe_customer_id ?? "not linked"}</p>
          </div>
        </Card>
        <Card title="Feature overrides">
          <ActionForm action={adminUpdateSalonAction} className="space-y-1">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value="features" />
            {(Object.keys(FEATURES) as Feature[]).map((k) => {
              const o = overrides.find((x) => x.feature === k);
              return (
                <div key={k} className="flex items-center justify-between gap-2 text-sm">
                  <span>{FEATURES[k].label} {FEATURES[k].phase > 1 && <span className="text-xs text-muted">(phase {FEATURES[k].phase})</span>} {effective.has(k) ? <Badge tone="green">on</Badge> : <Badge>off</Badge>}</span>
                  <select name={`f_${k}`} defaultValue={o ? (o.enabled ? "on" : "off") : "plan"} className="input w-28 py-1 text-xs"><option value="plan">From plan</option><option value="on">Force on</option><option value="off">Force off</option></select>
                </div>
              );
            })}
            <Submit className="btn-secondary mt-2">Save overrides</Submit>
          </ActionForm>
        </Card>
        <Card title="People with access">
          <ul className="space-y-1 text-sm">{members.map((m) => <li key={m.email} className="flex justify-between"><span>{m.name} <span className="text-muted">{m.email}</span> {m.mfa_enabled && <Badge tone="green">MFA</Badge>}</span><span className="text-muted">{m.role}</span></li>)}</ul>
        </Card>
        <Card title="Audit log">
          <ul className="space-y-1 text-xs">{log.map((l, i) => <li key={i} className="flex justify-between gap-2"><span>{l.action} <span className="text-muted">{l.email}</span></span><span className="text-muted">{fmtDateTime(l.created_at, "Europe/London")}</span></li>)}</ul>
        </Card>
      </div>
    </div>
  );
}
