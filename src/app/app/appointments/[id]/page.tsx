import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, PageHeader, STATUS_TONE } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { appointmentDetail, STATUS_LABEL } from "@/salon/appointments";
import { appointmentBalance, KIND_LABEL, METHOD_LABEL } from "@/salon/payments";
import { fmtDateTime, fmtTime, money } from "@/salon/time";
import { appUrl } from "@/salon/notifications";
import { depositsLive } from "@/salon/booking";
import { productSalesFor } from "@/salon/stock";
import { sellProductAction, unsellProductAction } from "../../stock/actions";
import { paymentLinkAction, discountAction, refundAction, rescheduleFormAction, setStatusAction, takePaymentAction, updateNotesAction } from "../actions";

export const metadata = { title: "Appointment" };

const NEXT_ACTIONS: Record<string, { status: string; label: string; cls?: string }[]> = {
  pending_payment: [{ status: "booked", label: "Confirm without deposit" }],
  booked: [{ status: "confirmed", label: "Mark confirmed" }, { status: "arrived", label: "Client arrived" }],
  confirmed: [{ status: "arrived", label: "Client arrived" }],
  arrived: [{ status: "in_progress", label: "Start" }],
  in_progress: [{ status: "completed", label: "Complete" }],
  no_show: [{ status: "booked", label: "Undo no-show" }],
  completed: [],
  cancelled: [],
};

export default async function AppointmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ skipped?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requireSalon();
  const tz = ctx.salon.timezone;
  const data = await ctx.db(async (db) => {
    const a = await appointmentDetail(db, id);
    if (!a) return null;
    const stock = ctx.features.has("stock");
    return {
      a, balance: await appointmentBalance(db, id), staff: await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE active ORDER BY sort`),
      sold: stock ? await productSalesFor(db, id) : [],
      products: stock ? await db.query<{ id: string; name: string; price_pence: number; stock_qty: number }>(
        `SELECT id, name, price_pence, stock_qty FROM products WHERE active AND kind = 'retail' AND stock_qty > 0 ORDER BY name`) : [],
    };
  });
  if (!data) notFound();
  const { a, balance, staff, sold, products } = data;
  const start = DateTime.fromJSDate(a.starts_at, { zone: tz });
  const canEdit = ctx.can("diary.manage_all") || a.items.every((i) => i.staff_id === ctx.staffId);
  const live = !["cancelled", "no_show", "completed"].includes(a.status);
  const refundable = a.payments.filter((p) => p.status === "succeeded" && p.kind !== "refund");

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={`${a.first_name ? `${a.first_name} ${a.last_name ?? ""}` : "Walk-in"} · ${start.toFormat("ccc d LLL, HH:mm")}`}
        subtitle={<span className="flex flex-wrap items-center gap-2">Ref {a.ref} <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge> <span className="capitalize">{a.source.replace("_", "-")} booking</span></span>}
        actions={<>
          <Link href={`/app/diary?date=${start.toISODate()}`} className="btn-secondary btn-sm">Open in diary</Link>
          {a.customer_id && <Link href={`/app/appointments/new?customer=${a.customer_id}`} className="btn-secondary btn-sm">Rebook</Link>}
        </>}
      />
      {sp.skipped && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Some repeat appointments clashed and were not booked: {sp.skipped}.</p>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Services">
            <table className="dtable">
              <thead><tr><th>Time</th><th>Service</th><th>With</th><th className="text-right">Price</th></tr></thead>
              <tbody>
                {a.items.map((i) => (
                  <tr key={i.id}>
                    <td className="whitespace-nowrap">{fmtTime(i.starts_at, tz)}–{fmtTime(i.ends_at, tz)}</td>
                    <td>{i.service_name}{i.processing_min > 0 && <span className="block text-xs text-muted">{i.active_min}m apply · {i.processing_min}m processing · {i.finish_min}m finish</span>}</td>
                    <td>{i.staff_name}</td>
                    <td className="text-right">{money(i.price_pence, ctx.salon.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sold.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
                {sold.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2">
                    <span>{x.qty} × {x.name}</span>
                    <span className="flex items-center gap-2">{money(x.qty * x.unit_price_pence)}
                      {ctx.can("payments.take") && live && (
                        <ActionForm action={unsellProductAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="movementId" value={x.id} /><Submit className="btn-ghost btn-sm" pendingText="…">Remove</Submit></ActionForm>
                      )}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-muted">Subtotal</span><span>{money(a.total_pence)}</span></div>
              {a.discount_pence > 0 && <div className="flex justify-between"><span className="text-muted">Discount</span><span>−{money(a.discount_pence)}</span></div>}
              <div className="flex justify-between"><span className="text-muted">Paid</span><span>{money(balance.paid - balance.refunded)}</span></div>
              <div className="flex justify-between text-base font-semibold"><span>Outstanding</span><span>{money(balance.outstanding)}</span></div>
            </div>
          </Card>

          {ctx.can("payments.take") && ctx.features.has("payments") && (
            <Card title="Checkout">
              {a.status === "cancelled" || a.status === "no_show" ? <p className="text-sm text-muted">This appointment did not go ahead.</p> : balance.outstanding > 0 ? (
                <ActionForm action={takePaymentAction} resetOnSuccess className="grid gap-3 sm:grid-cols-4">
                  <input type="hidden" name="id" value={a.id} />
                  <div><label className="label">Amount (£)</label><input name="amount" className="input" inputMode="decimal" defaultValue={(balance.outstanding / 100).toFixed(2)} required /></div>
                  <div><label className="label">Method</label>
                    <select name="method" className="input">
                      <option value="card_terminal">Card (in salon)</option><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option>
                    </select></div>
                  <div><label className="label">Tip (£)</label><input name="tip" className="input" inputMode="decimal" placeholder="0.00" /></div>
                  <div className="flex items-end"><Submit className="btn-primary w-full">Take payment</Submit></div>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="complete" defaultChecked className="accent-[#0e6b6b]" /> Mark completed when fully paid</label>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="receipt" defaultChecked={!!a.email} className="accent-[#0e6b6b]" /> Email a receipt</label>
                  <p className="text-xs text-muted sm:col-span-4">Split a bill by taking several payments with different methods.</p>
                </ActionForm>
              ) : <p className="text-sm text-emerald-700">Fully paid.</p>}
              {balance.outstanding > 0 && a.customer_id && a.status !== "cancelled" && a.status !== "no_show" && (
                depositsLive(ctx.salon) ? (
                  <ActionForm action={paymentLinkAction} className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
                    <input type="hidden" name="id" value={a.id} />
                    <span className="text-sm">Let the client pay {money(balance.outstanding)} by card from their phone:</span>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="send" defaultChecked className="accent-[#0e6b6b]" /> Email/text it to them</label>
                    <Submit className="btn-secondary btn-sm">Create card payment link</Submit>
                  </ActionForm>
                ) : <p className="mt-4 border-t border-line pt-4 text-xs text-muted">Want clients to pay by card online? <Link href="/app/settings#payments" className="underline">Set up card payments</Link>.</p>
              )}
              {ctx.features.has("stock") && a.status !== "cancelled" && a.status !== "no_show" && (
                <ActionForm action={sellProductAction} resetOnSuccess className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
                  <input type="hidden" name="id" value={a.id} />
                  <div className="min-w-48 flex-1"><label className="label">Sell a product</label>
                    <select name="productId" className="input" required defaultValue="">
                      <option value="" disabled>{products.length ? "Choose a product…" : "No retail products in stock"}</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price_pence)} ({p.stock_qty} left)</option>)}
                    </select></div>
                  <div><label className="label">Qty</label><input name="qty" type="number" min={1} max={20} defaultValue={1} className="input w-20" /></div>
                  <Submit className="btn-secondary">Add to bill</Submit>
                </ActionForm>
              )}
              <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
                <ActionForm action={discountAction} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={a.id} />
                  <div className="flex-1"><label className="label">Discount (£)</label><input name="discount" className="input" inputMode="decimal" defaultValue={(a.discount_pence / 100).toFixed(2)} /></div>
                  <Submit className="btn-secondary">Apply</Submit>
                </ActionForm>
                {((a.status as string) === "no_show" || (a.status as string) === "cancelled") && ctx.salon.no_show_fee_percent > 0 && (
                  <ActionForm action={takePaymentAction} className="flex items-end gap-2">
                    <input type="hidden" name="id" value={a.id} /><input type="hidden" name="kind" value="no_show_fee" /><input type="hidden" name="method" value="card_terminal" />
                    <div className="flex-1"><label className="label">No-show fee (£)</label><input name="amount" className="input" defaultValue={((a.total_pence * ctx.salon.no_show_fee_percent) / 10000).toFixed(2)} /></div>
                    <Submit className="btn-secondary">Charge</Submit>
                  </ActionForm>
                )}
              </div>
            </Card>
          )}

          <Card title="Payments">
            {a.payments.length === 0 ? <p className="text-sm text-muted">No payments yet.</p> : (
              <div className="overflow-x-auto"><table className="dtable">
                <thead><tr><th>When</th><th>Type</th><th>Method</th><th>Status</th><th className="text-right">Amount</th>{ctx.can("payments.refund") && <th />}</tr></thead>
                <tbody>
                  {a.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">{fmtDateTime(p.created_at, tz)}</td>
                      <td>{KIND_LABEL[p.kind]}</td>
                      <td>{METHOD_LABEL[p.method]}{p.provider === "stub" && <span className="ml-1 text-xs text-muted">(test)</span>}</td>
                      <td><Badge tone={p.status === "succeeded" ? "green" : p.status === "pending" ? "amber" : "gray"}>{p.status}</Badge></td>
                      <td className="text-right">{p.kind === "refund" ? "−" : ""}{money(p.amount_pence)}{p.tip_pence > 0 && <span className="block text-xs text-muted">+ {money(p.tip_pence)} tip</span>}</td>
                      {ctx.can("payments.refund") && (
                        <td>{refundable.some((r) => r.id === p.id) && (
                          <ActionForm action={refundAction} confirm="Record this refund?" className="flex gap-1">
                            <input type="hidden" name="id" value={a.id} /><input type="hidden" name="paymentId" value={p.id} />
                            <input name="amount" className="input w-20 py-1 text-xs" defaultValue={(p.amount_pence / 100).toFixed(2)} aria-label="Refund amount" />
                            <Submit className="btn-ghost btn-sm">Refund</Submit>
                          </ActionForm>
                        )}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </Card>

          <Card title="History">
            <ol className="space-y-2 text-sm">
              {a.events.map((e, i) => (
                <li key={i} className="flex gap-3"><span className="w-36 shrink-0 text-xs text-muted">{fmtDateTime(e.created_at, tz)}</span>
                  <span><span className="font-medium">{e.action.replace("status:", "Status → ").replace("_", " ")}</span> <span className="text-muted">by {e.actor_label ?? "system"}</span></span></li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Client">
            {a.customer_id ? (
              <div className="space-y-1 text-sm">
                <Link href={`/app/customers/${a.customer_id}`} className="link text-base">{a.first_name} {a.last_name}</Link>
                {a.phone && <p><a href={`tel:${a.phone}`} className="link">{a.phone}</a></p>}
                {a.email && <p className="truncate"><a href={`mailto:${a.email}`} className="link">{a.email}</a></p>}
                {a.allergies && <p className="mt-2 rounded-md bg-red-50 px-2 py-1 text-red-800"><strong>Allergies:</strong> {a.allergies}</p>}
                {a.customer_note && <p className="mt-2 rounded-md bg-canvas px-2 py-1">{a.customer_note}</p>}
              </div>
            ) : <p className="text-sm text-muted">Walk-in, no client details.</p>}
            {a.customer_notes && <p className="mt-3 text-sm"><span className="font-medium">Client's note:</span> {a.customer_notes}</p>}
          </Card>

          {canEdit && (
            <Card title="Status">
              {NEXT_ACTIONS[a.status].length === 0 && !["booked", "confirmed", "arrived"].includes(a.status) && <p className="text-sm text-muted">{a.status === "completed" ? "This appointment is complete." : "No further actions."}</p>}
              <div className="flex flex-wrap gap-2">
                {NEXT_ACTIONS[a.status].map((n) => (
                  <ActionForm key={n.status} action={setStatusAction}>
                    <input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value={n.status} />
                    <Submit className="btn-primary btn-sm">{n.label}</Submit>
                  </ActionForm>
                ))}
                {["booked", "confirmed", "arrived"].includes(a.status) && start < DateTime.now().plus({ hours: 1 }) && (
                  <ActionForm action={setStatusAction} confirm="Mark this client as a no-show?">
                    <input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="no_show" />
                    <Submit className="btn-danger btn-sm">No-show</Submit>
                  </ActionForm>
                )}
              </div>
              {live && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-red-700">Cancel appointment</summary>
                  <ActionForm action={setStatusAction} className="mt-2 space-y-2">
                    <input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="cancelled" />
                    <input name="reason" className="input" placeholder="Reason (optional)" />
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="notify" defaultChecked className="accent-[#0e6b6b]" /> Let the client know</label>
                    <Submit className="btn-danger btn-sm">Cancel appointment</Submit>
                  </ActionForm>
                </details>
              )}
            </Card>
          )}

          {canEdit && live && (
            <Card title="Move">
              <ActionForm action={rescheduleFormAction} className="space-y-2">
                <input type="hidden" name="id" value={a.id} />
                <div className="grid grid-cols-2 gap-2">
                  <input type="date" name="date" className="input" defaultValue={start.toISODate()!} aria-label="Date" />
                  <input type="time" name="time" step={300} className="input" defaultValue={start.toFormat("HH:mm")} aria-label="Time" />
                </div>
                {ctx.can("diary.manage_all") && (
                  <select name="staffId" className="input" defaultValue="" aria-label="Team member">
                    <option value="">Keep same team member</option>
                    {staff.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
                  </select>
                )}
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="notify" defaultChecked className="accent-[#0e6b6b]" /> Notify the client</label>
                <Submit className="btn-secondary btn-sm">Move appointment</Submit>
              </ActionForm>
            </Card>
          )}

          <Card title="Internal notes">
            <ActionForm action={updateNotesAction} className="space-y-2">
              <input type="hidden" name="id" value={a.id} />
              <textarea name="notes" className="input min-h-20" defaultValue={a.notes ?? ""} disabled={!canEdit} />
              {canEdit && <Submit className="btn-secondary btn-sm">Save notes</Submit>}
            </ActionForm>
          </Card>

          <Card title="Client link">
            <p className="text-xs text-muted">The client can view, pay, move or cancel here (within your policy):</p>
            <input readOnly className="input mt-1 text-xs" value={`${appUrl()}/manage/${a.manage_token}`} aria-label="Manage link" />
          </Card>
        </div>
      </div>
    </div>
  );
}
