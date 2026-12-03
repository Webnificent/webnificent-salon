import { DateTime } from "luxon";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { addWaitlistAction, updateWaitlistAction } from "./actions";

export const metadata = { title: "Waitlist" };

export default async function Waitlist() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "diary.manage_all");
  const d = await ctx.db(async (db) => ({
    rows: await db.query<{ id: string; client: string; email: string | null; phone: string | null; service: string | null; staff: string | null; earliest: string; latest: string; status: string; notes: string | null; open_cancellations: number }>(
      `SELECT w.id, trim(c.first_name || ' ' || c.last_name) AS client, c.email, c.phone, s.name AS service, st.display_name AS staff, w.earliest, w.latest, w.status, w.notes,
              (SELECT count(*) FROM appointments a WHERE a.status = 'cancelled' AND a.cancelled_at > now() - interval '7 days'
                 AND (a.starts_at AT TIME ZONE $1)::date BETWEEN w.earliest AND w.latest AND a.starts_at > now())::int AS open_cancellations
         FROM waitlist w JOIN customers c ON c.id = w.customer_id LEFT JOIN services s ON s.id = w.service_id LEFT JOIN staff st ON st.id = w.staff_id
        WHERE w.status IN ('waiting','offered') AND w.latest >= current_date ORDER BY w.earliest`, [ctx.salon.timezone]),
    customers: await db.query<{ id: string; name: string }>(`SELECT id, trim(first_name || ' ' || last_name) AS name FROM customers WHERE anonymised_at IS NULL ORDER BY first_name LIMIT 1000`),
    services: await db.query<{ id: string; name: string }>(`SELECT id, name FROM services WHERE active ORDER BY name`),
    staff: await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE active ORDER BY sort`),
  }));
  const today = DateTime.now().setZone(ctx.salon.timezone).toISODate()!;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <PageHeader title="Waitlist" subtitle="Clients waiting for an earlier slot. When someone cancels, offer the space here." />
        <Card>
          {d.rows.length === 0 ? <p className="text-sm text-muted">Nobody is waiting.</p> : (
            <ul className="divide-y divide-line">{d.rows.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <div className="flex-1"><p className="font-medium">{w.client} {w.status === "offered" && <Badge tone="amber">offered</Badge>} {w.open_cancellations > 0 && <Badge tone="green">{w.open_cancellations} cancellation{w.open_cancellations > 1 ? "s" : ""} in range</Badge>}</p>
                  <p className="text-muted">{w.service ?? "Any service"} · {w.staff ?? "anyone"} · {DateTime.fromISO(w.earliest).toFormat("d LLL")}–{DateTime.fromISO(w.latest).toFormat("d LLL")}{w.notes ? ` · ${w.notes}` : ""}</p></div>
                {(["notify", "booked", "removed"] as const).map((op) => (
                  <ActionForm key={op} action={updateWaitlistAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="op" value={op} />
                    <Submit className={op === "notify" ? "btn-primary btn-sm" : "btn-ghost btn-sm"}>{op === "notify" ? "Offer space" : op === "booked" ? "Booked" : "Remove"}</Submit></ActionForm>
                ))}
              </li>
            ))}</ul>
          )}
        </Card>
      </div>
      <Card title="Add to waitlist" className="self-start">
        <ActionForm action={addWaitlistAction} resetOnSuccess className="space-y-3">
          <select name="customerId" className="input" required defaultValue=""><option value="" disabled>Choose client…</option>{d.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select name="serviceId" className="input"><option value="">Any service</option>{d.services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select name="staffId" className="input"><option value="">Any team member</option>{d.staff.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}</select>
          <div className="grid grid-cols-2 gap-2"><input type="date" name="earliest" defaultValue={today} className="input" aria-label="From" required /><input type="date" name="latest" className="input" aria-label="To" /></div>
          <input name="notes" className="input" placeholder="Notes, e.g. mornings only" />
          <Submit>Add</Submit>
        </ActionForm>
      </Card>
    </div>
  );
}
