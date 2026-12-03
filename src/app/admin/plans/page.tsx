import { ActionForm, Submit } from "@/components/ActionForm";
import { Card, PageHeader } from "@/components/ui";
import { system } from "@/core/db";
import { FEATURES, type Feature } from "@/core/features";
import { adminUpdatePlanAction } from "../actions";

export const metadata = { title: "Plans · Admin" };

export default async function AdminPlans() {
  const plans = await system.query<{ code: string; name: string; price_pence: number; max_staff: number | null; max_locations: number; features: string[]; stripe_price_id: string | null; public: boolean }>(
    `SELECT * FROM plans ORDER BY sort`);
  return (
    <div className="space-y-4">
      <PageHeader title="Plans & features" subtitle="Changes apply to every salon on the plan immediately." />
      <div className="grid gap-4 lg:grid-cols-2">
        {plans.map((p) => (
          <Card key={p.code} title={`${p.name} (${p.code})`}>
            <ActionForm action={adminUpdatePlanAction} className="space-y-3">
              <input type="hidden" name="code" value={p.code} />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <input name="name" defaultValue={p.name} className="input" aria-label="Name" />
                <input name="price" defaultValue={(p.price_pence / 100).toFixed(2)} className="input" aria-label="Monthly price £" />
                <input name="max_staff" defaultValue={p.max_staff ?? ""} placeholder="∞ staff" className="input" aria-label="Max staff" />
                <input name="max_locations" defaultValue={p.max_locations} className="input" aria-label="Max locations" />
              </div>
              <input name="stripe_price_id" defaultValue={p.stripe_price_id ?? ""} placeholder="Stripe price id (optional)" className="input" />
              <div className="grid grid-cols-2 gap-1 text-xs">
                {(Object.keys(FEATURES) as Feature[]).map((k) => (
                  <label key={k} className="flex items-center gap-1.5"><input type="checkbox" name={`f_${k}`} defaultChecked={p.features.includes(k)} className="accent-[#0e6b6b]" />{FEATURES[k].label}</label>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="public" defaultChecked={p.public} className="accent-[#0e6b6b]" /> Show on pricing page</label>
              <Submit className="btn-secondary">Save plan</Submit>
            </ActionForm>
          </Card>
        ))}
      </div>
    </div>
  );
}
