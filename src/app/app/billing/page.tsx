import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { system } from "@/core/db";
import { FEATURES, type Feature } from "@/core/features";
import { SMS_BUNDLES } from "@/core/billing/subscriptions";
import { paymentsMode } from "@/core/billing/stripe";
import { fmtDate, money } from "@/salon/time";
import { cancelAction, changePlanAction, smsAction } from "./actions";

export const metadata = { title: "Plan & billing" };

export default async function Billing({ searchParams }: { searchParams: Promise<{ subscribed?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  assertCan(ctx.role, "billing.manage");
  const plans = await system.query<{ code: string; name: string; price_pence: number; max_staff: number | null; max_locations: number; features: string[] }>(
    `SELECT code, name, price_pence, max_staff, max_locations, features FROM plans WHERE public ORDER BY sort`);
  const invoices = await ctx.db((db) => db.query<{ id: string; plan_code: string; amount_pence: number; status: string; period_start: Date; period_end: Date }>(
    `SELECT id, plan_code, amount_pence, status, period_start, period_end FROM subscription_invoices ORDER BY created_at DESC LIMIT 24`));
  const s = ctx.salon;
  const highlight: Feature[] = ["waitlist", "advanced_crm", "colour_formulas", "gift_cards", "marketing", "stock", "commission", "memberships", "loyalty", "advanced_reports", "custom_domain", "multi_location", "api_access", "ai_assistant"];
  return (
    <div className="space-y-4">
      <PageHeader title="Plan & billing" subtitle="Simple monthly pricing. No booking commission, no hidden fees." />
      {sp.subscribed && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Thanks! Your subscription is active.</p>}
      {paymentsMode() === "stub" && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Billing is in test mode: plan changes apply instantly and no card is charged.</p>}
      <Card title="Current plan">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-lg font-bold">{ctx.plan.name}</span>
          <Badge tone={s.subscription_status === "active" ? "green" : s.subscription_status === "trialing" ? "blue" : "red"}>{s.subscription_status}</Badge>
          {s.subscription_status === "trialing" && s.trial_ends_at && <span className="text-muted">Trial ends {fmtDate(s.trial_ends_at, s.timezone)}</span>}
          {s.current_period_end && s.subscription_status !== "trialing" && <span className="text-muted">{s.subscription_status === "cancelled" ? "Access until" : "Renews"} {fmtDate(s.current_period_end, s.timezone)}</span>}
        </div>
      </Card>
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
        {plans.map((p) => {
          const current = p.code === s.plan_code && s.subscription_status === "active";
          return (
            <div key={p.code} className={`card flex flex-col p-4 ${p.code === s.plan_code ? "border-brand ring-2 ring-brand/20" : ""}`}>
              <p className="font-semibold">{p.name}</p>
              <p className="mt-1 text-2xl font-bold">{money(p.price_pence)}<span className="text-sm font-normal text-muted">{p.code === "enterprise" ? "+" : ""}/mo</span></p>
              <p className="text-xs text-muted">{p.max_staff == null ? "Unlimited staff" : p.max_staff === 1 ? "1 user" : `Up to ${p.max_staff} staff`}{p.max_locations > 1 ? ` · ${p.max_locations} locations` : ""}</p>
              <ul className="mt-3 flex-1 space-y-1 text-xs">
                <li>✓ Diary, online booking, clients, payments</li>
                <li>✓ Email & SMS reminders</li>
                {highlight.filter((f) => p.features.includes(f)).map((f) => <li key={f}>✓ {FEATURES[f].label}{FEATURES[f].phase > 1 ? <span className="text-muted"> (coming)</span> : ""}</li>)}
              </ul>
              <ActionForm action={changePlanAction} className="mt-3">
                <input type="hidden" name="plan" value={p.code} />
                <Submit className={current ? "btn-secondary w-full" : "btn-primary w-full"}>{current ? "Current plan" : p.code === s.plan_code ? "Subscribe" : "Switch"}</Submit>
              </ActionForm>
            </div>
          );
        })}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`SMS credits (${s.sms_credits} left)`}>
          <ActionForm action={smsAction} className="flex flex-wrap gap-2">
            <select name="bundle" className="input w-auto">{SMS_BUNDLES.map((b, i) => <option key={i} value={i}>{b.credits} texts – {money(b.price_pence)}</option>)}</select>
            <Submit className="btn-secondary">Buy credits</Submit>
          </ActionForm>
        </Card>
        <Card title="Invoices">
          {invoices.length === 0 ? <p className="text-sm text-muted">No invoices yet.</p> : (
            <ul className="space-y-1 text-sm">{invoices.map((i) => (
              <li key={i.id} className="flex justify-between"><span>{fmtDate(i.period_start, s.timezone)} · {i.plan_code}</span><span>{money(i.amount_pence)} <Badge tone={i.status === "paid" ? "green" : "red"}>{i.status}</Badge></span></li>
            ))}</ul>
          )}
        </Card>
      </div>
      {s.subscription_status === "active" && (
        <details className="card p-4">
          <summary className="cursor-pointer text-sm font-medium text-red-700">Cancel subscription</summary>
          <ActionForm action={cancelAction} className="mt-3 flex flex-wrap gap-2">
            <input name="confirm" className="input max-w-xs" placeholder="Type CANCEL" />
            <Submit className="btn-danger">Cancel subscription</Submit>
          </ActionForm>
        </details>
      )}
    </div>
  );
}
