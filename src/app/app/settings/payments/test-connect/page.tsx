import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { paymentsMode } from "@/core/billing/stripe";
import { ActionForm, Submit } from "@/components/ActionForm";
import { finishTestConnectAction } from "../../actions";

export const metadata = { title: "Set up card payments (test)" };

/** Stand-in for Stripe's hosted sign-up while Webnificent has no live Stripe keys. */
export default async function TestConnect() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "billing.manage");
  if (paymentsMode() !== "stub") redirect("/app/settings/payments/connect");
  return (
    <div className="mx-auto max-w-md py-6">
      <div className="card p-6">
        <p className="rounded-md bg-amber-100 px-2 py-1 text-center text-xs font-semibold text-amber-900">TEST MODE · no real account is created</p>
        <h1 className="mt-4 text-lg font-bold">Get paid by card with Stripe</h1>
        <p className="mt-1 text-sm text-muted">
          When this is live, this step opens Stripe&apos;s secure sign-up. You&apos;ll be asked for your business details,
          your bank account for payouts and a photo ID. It usually takes about 5 minutes.
        </p>
        <ul className="mt-4 space-y-1 text-sm">
          <li>✓ Business name: <strong>{ctx.salon.name}</strong></li>
          <li>✓ Bank account: <span className="text-muted">•••• 1234 (test)</span></li>
          <li>✓ Identity: <span className="text-muted">verified (test)</span></li>
        </ul>
        <ActionForm action={finishTestConnectAction} className="mt-5 space-y-2">
          <Submit className="btn-primary w-full">Finish setup</Submit>
        </ActionForm>
        <Link href="/app/settings#payments" className="mt-3 block text-center text-sm text-muted underline">Back to settings</Link>
      </div>
    </div>
  );
}
