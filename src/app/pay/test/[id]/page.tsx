import { notFound, redirect } from "next/navigation";
import { system } from "@/core/db";
import { sha256, safeEqual } from "@/core/crypto";
import { completeOnlinePayment } from "@/salon/payments";
import { money } from "@/salon/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Test payment", robots: { index: false } };

/**
 * Stand-in for Stripe Checkout while no Stripe keys are configured, so the whole deposit flow can be
 * tested end to end. Disabled automatically once STRIPE_SECRET_KEY is set.
 */
async function load(id: string, t: string) {
  if (process.env.STRIPE_SECRET_KEY || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const p = await system.maybe<{ id: string; amount_pence: number; status: string; note: string | null; token: string; salon: string; kind: string }>(
    `SELECT p.id, p.kind, p.amount_pence, p.status, p.note, a.manage_token AS token, s.name AS salon
       FROM payments p JOIN appointments a ON a.id = p.appointment_id JOIN salons s ON s.id = p.salon_id WHERE p.id = $1 AND p.provider = 'stub'`, [id]);
  if (!p || !p.note || !safeEqual(p.note, `stub:${sha256(t)}`)) return null;
  return p;
}

export default async function TestPay({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params;
  const { t = "" } = await searchParams;
  const p = await load(id, t);
  if (!p) notFound();
  async function pay() {
    "use server";
    const again = await load(id, t);
    if (!again) return;
    await completeOnlinePayment(id, `test_${Date.now()}`);
    redirect(`/manage/${again.token}?paid=1`);
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-100 p-4">
      <form action={pay} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow">
        <p className="rounded-md bg-amber-100 px-2 py-1 text-center text-xs font-semibold text-amber-900">TEST MODE · no real card is charged</p>
        <h1 className="mt-4 text-lg font-bold">{p.kind === "deposit" ? "Deposit" : "Payment"} for {p.salon}</h1>
        <p className="mt-1 text-3xl font-bold">{money(p.amount_pence)}</p>
        <div className="mt-4 space-y-2">
          <input disabled value="4242 4242 4242 4242" className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm" aria-label="Card number" />
          <div className="flex gap-2"><input disabled value="12/34" className="w-1/2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm" aria-label="Expiry" /><input disabled value="123" className="w-1/2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm" aria-label="CVC" /></div>
        </div>
        {p.status === "succeeded" ? <p className="mt-4 text-sm text-emerald-700">Already paid.</p> :
          <button className="mt-4 w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white">Pay {money(p.amount_pence)}</button>}
      </form>
    </div>
  );
}
