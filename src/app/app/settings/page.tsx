import { ActionForm, Submit } from "@/components/ActionForm";
import { Card, Checkbox, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { WEEKDAYS } from "@/salon/staff";
import { paymentsMode } from "@/core/billing/stripe";
import { resetTestConnectAction, saveBookingRulesAction, saveDetailsAction, saveOpeningHoursAction, savePaymentsAction } from "./actions";
import { canTakeCards, connectState, describeRequirement, isTestAccount } from "@/salon/connect";
import type { SalonCtx } from "@/salon/context";
import { Badge } from "@/components/ui";

export const metadata = { title: "Settings" };

export default async function Settings({ searchParams }: { searchParams: Promise<{ payments?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  assertCan(ctx.role, "settings.manage");
  const s = ctx.salon;
  const hours = await ctx.db((db) => db.query<{ weekday: number; opens: string; closes: string }>(
    `SELECT weekday, to_char(opens,'HH24:MI') AS opens, to_char(closes,'HH24:MI') AS closes FROM opening_hours ORDER BY weekday`));
  const zones = Intl.supportedValuesOf("timeZone").filter((z) => z.startsWith("Europe/") || z === s.timezone);
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Settings" />
      <Card title="Salon details">
        <ActionForm action={saveDetailsAction} className="grid gap-4 sm:grid-cols-2">
          <Input label="Salon name" name="name" defaultValue={s.name} required />
          <Input label="Contact email" name="email" type="email" defaultValue={s.email ?? ""} hint="Clients can reply to this address." />
          <Input label="Phone" name="phone" defaultValue={s.phone ?? ""} />
          <Select label="Time zone" name="timezone" defaultValue={s.timezone} options={zones.map((z) => ({ value: z, label: z.replace("_", " ") }))} />
          <div className="sm:col-span-2"><Textarea label="Address" name="address" defaultValue={s.address ?? ""} /></div>
          <Input label="VAT number" name="vat_number" defaultValue={s.vat_number ?? ""} hint="Shown on receipts if set." />
          <div className="sm:col-span-2"><Submit>Save details</Submit></div>
        </ActionForm>
      </Card>

      <Card title="Opening hours">
        <ActionForm action={saveOpeningHoursAction} className="space-y-2">
          {WEEKDAYS.map((label, i) => {
            const h = hours.find((x) => x.weekday === i + 1);
            return (
              <div key={label} className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex w-20 items-center gap-2"><input type="checkbox" name={`open_${i + 1}`} defaultChecked={!!h} className="accent-[#0e6b6b]" />{label}</label>
                <input type="time" name={`opens_${i + 1}`} defaultValue={h?.opens ?? "09:00"} className="input w-28 py-1" aria-label={`${label} opens`} />–
                <input type="time" name={`closes_${i + 1}`} defaultValue={h?.closes ?? "17:30"} className="input w-28 py-1" aria-label={`${label} closes`} />
              </div>
            );
          })}
          <p className="text-xs text-muted">Online booking only offers times when you're open and the team member is working.</p>
          <Submit>Save opening hours</Submit>
        </ActionForm>
      </Card>

      <Card title="Online booking rules">
        <ActionForm action={saveBookingRulesAction} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Checkbox name="booking_enabled" defaultChecked={s.booking_enabled} label="Accept online bookings" /></div>
          <Select label="Time slot steps" name="slot_interval_min" defaultValue={String(s.slot_interval_min)} options={[5, 10, 15, 20, 30, 60].map((m) => ({ value: String(m), label: `Every ${m} minutes` }))} />
          <Input label="Minimum notice (hours)" name="booking_lead_hours" type="number" min={0} defaultValue={Math.round(s.booking_lead_min / 60)} />
          <Input label="Book up to (days ahead)" name="booking_window_days" type="number" min={1} max={365} defaultValue={s.booking_window_days} />
          <Input label="Online cancel/move notice (hours)" name="cancel_notice_hours" type="number" min={0} defaultValue={s.cancel_notice_hours} />
          <Input label="New client deposit (% of booking)" name="new_client_deposit_percent" type="number" min={0} max={100} defaultValue={s.new_client_deposit_percent} hint="0 = only service-level deposits apply." />
          <Input label="No-show fee (% of booking)" name="no_show_fee_percent" type="number" min={0} max={100} defaultValue={s.no_show_fee_percent} />
          <div className="sm:col-span-2"><Textarea label="Cancellation policy" name="cancellation_policy" defaultValue={s.cancellation_policy ?? ""} hint="Clients must accept this when booking." /></div>
          <div className="sm:col-span-2"><Checkbox name="allow_guest_booking" defaultChecked={s.allow_guest_booking} label="Allow booking without creating an account" /></div>
          <div className="sm:col-span-2"><Submit>Save booking rules</Submit></div>
        </ActionForm>
      </Card>

      {ctx.features.has("payments") && <PaymentsCard ctx={ctx} notice={sp.payments} />}
    </div>
  );
}

function PaymentsCard({ ctx, notice }: { ctx: SalonCtx; notice?: string }) {
  const s = ctx.salon;
  const state = connectState(s);
  const test = paymentsMode() === "stub";
  const owner = ctx.can("billing.manage") && !ctx.user.readOnly;
  const todo = [...new Set(s.stripe_requirements_due.map(describeRequirement))];
  const badge = { not_started: <Badge tone="gray">Not set up</Badge>, in_progress: <Badge tone="amber">Setup not finished</Badge>,
    action_needed: <Badge tone="amber">Stripe needs more details</Badge>, ready: <Badge tone="green">Live</Badge> }[state];
  return (
    <div id="payments" className="scroll-mt-4">
      <Card title={<span className="flex items-center gap-2">Card payments {badge}</span>}>
        <div className="space-y-4 text-sm">
          {notice === "owner-only" && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Only the salon owner can set up card payments.</p>}
          {notice === "back" && state === "ready" && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800">You&apos;re all set. Clients can now pay deposits by card, and the money goes straight to your bank.</p>}
          {test && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900"><strong>Test mode:</strong> no real money moves yet. You can try the whole setup and a deposit payment safely.</p>}

          {state === "ready" ? (
            <div className="space-y-1">
              <p>Card payments are switched on. Deposits and payment links are paid straight into your own Stripe account and on to your bank.</p>
              <p className="text-muted">Webnificent takes no commission. Stripe&apos;s standard card fee is the only charge.</p>
              <div className="flex flex-wrap gap-2 pt-2">
                {!test && <a href="https://dashboard.stripe.com/" target="_blank" rel="noreferrer" className="btn-secondary btn-sm">Open your Stripe dashboard</a>}
                {test && owner && isTestAccount(s.stripe_account_id) && (
                  <ActionForm action={resetTestConnectAction}><Submit className="btn-ghost btn-sm">Reset test setup</Submit></ActionForm>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p>Take deposits and card payments online, paid straight into your bank account. Setup is free and takes about 5 minutes with Stripe, the payment company used by millions of businesses.</p>
              <ul className="space-y-1 text-muted">
                <li>✓ No commission from Webnificent</li>
                <li>✓ Payouts to your bank, usually within 2 to 3 working days</li>
                <li>✓ Cut no-shows by asking new clients for a deposit</li>
              </ul>
              {todo.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Stripe still needs: {todo.join(", ")}.</p>}
              {owner ? (
                <a href="/app/settings/payments/connect" className="btn-primary inline-block">{state === "not_started" ? "Set up card payments" : "Continue setup with Stripe"}</a>
              ) : <p className="text-muted">Ask the salon owner to set this up.</p>}
            </div>
          )}

          <ActionForm action={savePaymentsAction} className="space-y-3 border-t border-line pt-4">
            <Checkbox name="payments_enabled" defaultChecked={s.payments_enabled && canTakeCards(s)} label="Take deposits and prepayments online" />
            <p className="text-xs text-muted">Set deposit amounts on each service, or a deposit for new clients under Online booking rules.</p>
            <Submit>Save</Submit>
          </ActionForm>
        </div>
      </Card>
    </div>
  );
}
