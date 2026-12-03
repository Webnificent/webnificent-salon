import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Checkbox, Input } from "@/components/ui";
import { SalonNameAndSlug } from "@/components/SlugField";
import { system } from "@/core/db";
import { money } from "@/salon/time";
import { signupAction } from "../actions";
import { TRIAL_DAYS } from "@/salon/signup";

export const metadata = { title: "Start your free trial" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const sp = await searchParams;
  const plans = await system.query<{ code: string; name: string; price_pence: number; max_staff: number | null }>(
    `SELECT code, name, price_pence, max_staff FROM plans WHERE public ORDER BY sort`,
  );
  const host = new URL(process.env.APP_URL ?? "http://localhost:3000").host;
  return (
    <div className="card p-6">
      <h1 className="text-xl font-bold">Start your {TRIAL_DAYS}-day free trial</h1>
      <p className="mt-1 text-sm text-muted">No card needed. No booking commission, ever.</p>
      <ActionForm action={signupAction} className="mt-5 space-y-4">
        <SalonNameAndSlug host={host} />
        <Input label="Your name" name="ownerName" autoComplete="name" required />
        <Input label="Email" name="email" type="email" autoComplete="email" required />
        <Input label="Mobile (optional)" name="phone" type="tel" autoComplete="tel" />
        <Input label="Password" name="password" type="password" autoComplete="new-password" minLength={10} required hint="At least 10 characters." />
        <div>
          <span className="label">Plan</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {plans.map((p) => (
              <label key={p.code} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line p-3 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                <input type="radio" name="plan" value={p.code} defaultChecked={(sp.plan ?? "starter") === p.code} className="accent-[#0e6b6b]" />
                <span>
                  <span className="font-semibold">{p.name}</span> · {money(p.price_pence)}{p.code === "enterprise" ? "+" : ""}/mo
                  <span className="block text-xs text-muted">{p.max_staff == null ? "Multiple locations" : p.max_staff === 1 ? "1 user" : `Up to ${p.max_staff} staff`}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <Checkbox name="starterServices" defaultChecked label="Add a starter service menu I can edit" />
        <Checkbox name="terms" label={<>I agree to the terms of service and privacy policy</>} />
        <Submit className="btn-primary w-full" pendingText="Creating your salon…">Create my salon</Submit>
      </ActionForm>
      <p className="mt-4 text-center text-sm">Already have an account? <Link href="/login" className="link">Sign in</Link></p>
    </div>
  );
}
