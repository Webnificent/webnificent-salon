import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, Submit } from "@/components/ActionForm";
import { CustomerFields } from "@/components/CustomerFields";
import { Badge, Card, PageHeader, Stat, STATUS_TONE } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { customerStats } from "@/salon/customers";
import { STATUS_LABEL, type Status } from "@/salon/appointments";
import { fmtDate, fmtDateTime, money } from "@/salon/time";
import { assertCan } from "@/core/rbac";
import { deleteCustomerAction, updateCustomerAction } from "../actions";

export const metadata = { title: "Client" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requireSalon();
  assertCan(ctx.role, "customers.view");
  const tz = ctx.salon.timezone;
  const data = await ctx.db(async (db) => {
    const c = await db.maybe<{
      id: string; first_name: string; last_name: string; email: string | null; phone: string | null; birthday: string | null; notes: string | null;
      allergies: string | null; tags: string[]; preferred_staff_id: string | null; accepts_email_marketing: boolean; accepts_sms_marketing: boolean;
      accepts_reminders: boolean; blocked: boolean; source: string; created_at: Date; consent_recorded_at: Date | null; anonymised_at: Date | null; user_id: string | null;
    }>(`SELECT * FROM customers WHERE id = $1`, [id]);
    if (!c) return null;
    const appts = await db.query<{ id: string; ref: string; starts_at: Date; status: Status; total_pence: number; services: string; staff: string }>(
      `SELECT a.id, a.ref, a.starts_at, a.status, a.total_pence - a.discount_pence AS total_pence,
              string_agg(i.service_name, ', ' ORDER BY i.sort) AS services, string_agg(DISTINCT s.display_name, ', ') AS staff
         FROM appointments a JOIN appointment_items i ON i.appointment_id = a.id JOIN staff s ON s.id = i.staff_id
        WHERE a.customer_id = $1 GROUP BY a.id ORDER BY a.starts_at DESC LIMIT 100`, [id]);
    const staff = await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE active ORDER BY sort`);
    const messages = await db.query<{ key: string; channel: string; status: string; created_at: Date }>(
      `SELECT key, channel, status, created_at FROM notifications WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`, [id]);
    return { c, appts, staff, messages, stats: await customerStats(db, id) };
  });
  if (!data) notFound();
  const { c, appts, staff, stats, messages } = data;
  const upcoming = appts.filter((a) => a.starts_at > new Date() && !["cancelled", "no_show"].includes(a.status));
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={`${c.first_name} ${c.last_name}`}
        subtitle={<span className="flex flex-wrap gap-1.5">Client since {fmtDate(c.created_at, tz)} {c.blocked && <Badge tone="red">Blocked online</Badge>} {c.user_id && <Badge tone="brand">Has portal account</Badge>} {c.tags.map((t) => <Badge key={t}>{t}</Badge>)}</span>}
        actions={!c.anonymised_at && <Link href={`/app/appointments/new?customer=${c.id}`} className="btn-primary">+ Book</Link>} />
      {c.allergies && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800"><strong>Allergies / sensitivities:</strong> {c.allergies}</div>}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Visits" value={stats.visits} sub={stats.last_visit ? `Last ${fmtDate(stats.last_visit, tz)}` : "No completed visits"} />
        <Stat label="Lifetime spend" value={money(stats.spend)} sub={stats.visits ? `${money(Math.round(stats.spend / Math.max(stats.visits, 1)))} average` : undefined} />
        <Stat label="No-shows" value={stats.no_shows} sub={`${stats.cancellations} cancellations`} />
        <Stat label="Next visit" value={stats.next_visit ? fmtDate(stats.next_visit, tz).replace(/ \d{4}$/, "") : "—"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <Card title={`Appointments (${appts.length})`}>
            {appts.length === 0 ? <p className="text-sm text-muted">No appointments yet.</p> : (
              <ul className="divide-y divide-line">
                {appts.map((a) => (
                  <li key={a.id}><Link href={`/app/appointments/${a.id}`} className="flex flex-wrap items-center gap-2 py-2 text-sm hover:bg-canvas">
                    <span className="w-40 text-muted">{fmtDateTime(a.starts_at, tz)}</span>
                    <span className="flex-1">{a.services} <span className="text-muted">· {a.staff}</span></span>
                    <span>{money(a.total_pence)}</span>
                    <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                  </Link></li>
                ))}
              </ul>
            )}
            {upcoming.length > 0 && <p className="mt-2 text-xs text-muted">{upcoming.length} upcoming.</p>}
          </Card>
          <Card title="Messages sent">
            {messages.length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
              <ul className="space-y-1 text-sm">{messages.map((m, i) => <li key={i} className="flex justify-between"><span>{m.key.replace(/_/g, " ")} ({m.channel})</span><span className="text-muted">{m.status} · {fmtDate(m.created_at, tz)}</span></li>)}</ul>
            )}
          </Card>
        </div>
        <div className="space-y-4 lg:col-span-2">
          {!c.anonymised_at && (
            <Card title="Details">
              <ActionForm action={updateCustomerAction} className="space-y-4">
                <input type="hidden" name="id" value={c.id} />
                <fieldset disabled={!ctx.can("customers.manage")} className="space-y-4">
                  <CustomerFields c={c} staff={staff} showBlock />
                </fieldset>
                {ctx.can("customers.manage") && <Submit>Save</Submit>}
                {c.consent_recorded_at && <p className="text-xs text-muted">Consent last recorded {fmtDateTime(c.consent_recorded_at, tz)}.</p>}
              </ActionForm>
            </Card>
          )}
          {(ctx.can("customers.export") || ctx.can("customers.delete")) && !c.anonymised_at && (
            <Card title="Data protection (GDPR)">
              {ctx.can("customers.export") && <a href={`/app/export/customer?id=${c.id}`} className="btn-secondary btn-sm">Download all data (JSON)</a>}
              {ctx.can("customers.delete") && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-red-700">Erase this client's personal data</summary>
                  <ActionForm action={deleteCustomerAction} className="mt-2 space-y-2">
                    <input type="hidden" name="id" value={c.id} />
                    <p className="text-xs text-muted">Removes name, contact details, notes and messages. Anonymous sales records are kept for tax purposes. This can't be undone.</p>
                    <input name="confirm" className="input" placeholder="Type DELETE to confirm" />
                    <Submit className="btn-danger btn-sm">Erase personal data</Submit>
                  </ActionForm>
                </details>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
