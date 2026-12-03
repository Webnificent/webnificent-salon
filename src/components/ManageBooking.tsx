"use client";

import { useState, useTransition } from "react";
import { BookingFlow, type BookingFlowProps } from "./BookingFlow";

type R = { error?: string; redirect?: string };

export function ManageActions(props: {
  token: string; canChange: boolean; pendingPayment: boolean; brand: string;
  cancel: (token: string, reason: string) => Promise<R>; pay: (token: string) => Promise<R>;
  flow: Omit<BookingFlowProps, "book" | "reschedule">; serviceIds: string[]; staffId: string | null;
  reschedule: (token: string, start: number) => Promise<R>;
}) {
  const [mode, setMode] = useState<"none" | "move" | "cancel">("none");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<R>) => start(async () => { const r = await fn(); if (r.error) setError(r.error); else if (r.redirect) window.location.href = r.redirect; });
  return (
    <div className="space-y-3">
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}
      {props.pendingPayment && (
        <button disabled={pending} onClick={() => run(() => props.pay(props.token))} className="w-full rounded-xl py-3 text-sm font-semibold text-white" style={{ background: props.brand }}>
          {pending ? "Opening payment…" : "Pay deposit to confirm"}
        </button>
      )}
      {props.canChange && mode === "none" && (
        <div className="flex gap-2">
          {!props.pendingPayment && <button onClick={() => setMode("move")} className="flex-1 rounded-xl border border-gray-300 bg-white py-2.5 text-sm font-medium">Change time</button>}
          <button onClick={() => setMode("cancel")} className="flex-1 rounded-xl border border-gray-300 bg-white py-2.5 text-sm font-medium text-red-700">Cancel booking</button>
        </div>
      )}
      {mode === "cancel" && (
        <form action={(f) => run(() => props.cancel(props.token, String(f.get("reason") ?? "")))} className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-sm font-medium">Cancel this appointment?</p>
          <input name="reason" placeholder="Reason (optional)" className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <button disabled={pending} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">{pending ? "Cancelling…" : "Yes, cancel"}</button>
            <button type="button" onClick={() => setMode("none")} className="rounded-lg px-4 py-2 text-sm">Keep it</button>
          </div>
        </form>
      )}
      {mode === "move" && (
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="mb-3 text-sm font-medium">Choose a new time</p>
          <BookingFlow {...props.flow} book={async () => ({})} reschedule={{ token: props.token, serviceIds: props.serviceIds, staffId: props.staffId, onPick: props.reschedule }} />
          <button onClick={() => setMode("none")} className="mt-3 text-sm text-gray-500">Never mind</button>
        </div>
      )}
    </div>
  );
}
