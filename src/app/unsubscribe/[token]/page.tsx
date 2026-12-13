import { notFound } from "next/navigation";
import { system } from "@/core/db";
import { unsubscribe, verifyUnsubscribeToken } from "@/salon/marketing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Unsubscribe", robots: { index: false } };

/** One-click opt-out from a salon's marketing. A button (not the link itself) confirms, so email link scanners can't unsubscribe people. */
export default async function Unsubscribe({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;
  const { done } = await searchParams;
  const id = verifyUnsubscribeToken(token);
  if (!id) notFound();
  const salon = await system.maybe<{ name: string }>(`SELECT s.name FROM customers c JOIN salons s ON s.id = c.salon_id WHERE c.id = $1`, [id]);
  if (!salon) notFound();
  async function confirm() {
    "use server";
    const cid = verifyUnsubscribeToken(token);
    if (cid) await unsubscribe(cid);
    const { redirect } = await import("next/navigation");
    redirect(`/unsubscribe/${token}?done=1`);
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 text-center">
        {done ? (
          <>
            <h1 className="text-lg font-bold">You&apos;re unsubscribed</h1>
            <p className="mt-2 text-sm text-gray-600">You won&apos;t get offers or news from {salon.name} any more. You&apos;ll still get messages about bookings you make.</p>
          </>
        ) : (
          <form action={confirm}>
            <h1 className="text-lg font-bold">Stop offers from {salon.name}?</h1>
            <p className="mt-2 text-sm text-gray-600">You&apos;ll still get confirmations and reminders for your appointments.</p>
            <button className="mt-4 w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white">Unsubscribe</button>
          </form>
        )}
      </div>
    </div>
  );
}
