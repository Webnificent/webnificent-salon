import { notFound } from "next/navigation";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { WEEKDAYS } from "@/salon/staff";
import { fmtDateTime } from "@/salon/time";
import { reviewTimeOffAction, saveHoursAction, saveStaffServicesAction, updateStaffAction } from "../actions";

export const metadata = { title: "Team member" };

export default async function StaffMember({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requireSalon();
  assertCan(ctx.role, "staff.view");
  const tz = ctx.salon.timezone;
  const data = await ctx.db(async (db) => {
    const s = await db.maybe<{ id: string; display_name: string; email: string | null; phone: string | null; title: string | null; bio: string | null; color: string; employment: string; bookable: boolean; active: boolean }>(
      `SELECT * FROM staff WHERE id = $1`, [id]);
    if (!s) return null;
    return {
      s,
      hours: await db.query<{ weekday: number; starts: string; ends: string }>(`SELECT weekday, to_char(starts,'HH24:MI') AS starts, to_char(ends,'HH24:MI') AS ends FROM staff_hours WHERE staff_id = $1 ORDER BY weekday, starts`, [id]),
      services: await db.query<{ id: string; name: string; on: boolean }>(`SELECT s.id, s.name, EXISTS (SELECT 1 FROM staff_services ss WHERE ss.service_id = s.id AND ss.staff_id = $1) AS on FROM services s WHERE s.active ORDER BY s.sort, s.name`, [id]),
      off: await db.query<{ id: string; kind: string; starts_at: Date; ends_at: Date; reason: string | null; status: string }>(
        `SELECT id, kind, starts_at, ends_at, reason, status FROM staff_time_off WHERE staff_id = $1 AND ends_at > now() - interval '30 days' ORDER BY starts_at`, [id]),
      stats: await db.one<{ appts: number; revenue: number }>(
        `SELECT count(DISTINCT a.id)::int AS appts, COALESCE(SUM(i.price_pence),0)::int AS revenue FROM appointment_items i JOIN appointments a ON a.id = i.appointment_id
          WHERE i.staff_id = $1 AND a.status = 'completed' AND a.starts_at > now() - interval '30 days'`, [id]),
    };
  });
  if (!data) notFound();
  const { s, hours, services, off, stats } = data;
  const manage = ctx.can("staff.manage");
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={s.display_name} subtitle={`${s.title ?? "Team member"} · ${stats.appts} completed appointments in the last 30 days · £${(stats.revenue / 100).toFixed(2)} service sales`} />
      {sp.created && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Added. They've been given your opening hours and all services. Adjust below.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Working hours">
          <ActionForm action={saveHoursAction} className="space-y-2">
            <input type="hidden" name="id" value={s.id} />
            <fieldset disabled={!manage} className="space-y-2">
              {WEEKDAYS.map((label, i) => {
                const d = i + 1;
                const shifts = hours.filter((h) => h.weekday === d);
                return (
                  <div key={d} className="grid grid-cols-[70px_1fr] items-center gap-2 text-sm">
                    <label className="flex items-center gap-2"><input type="checkbox" name={`on_${d}`} defaultChecked={shifts.length > 0} className="accent-[#0e6b6b]" />{label}</label>
                    <div className="flex flex-wrap items-center gap-1">
                      <input type="time" name={`s1_${d}`} defaultValue={shifts[0]?.starts ?? "09:00"} className="input w-28 py-1" aria-label={`${label} start`} />–
                      <input type="time" name={`e1_${d}`} defaultValue={shifts[0]?.ends ?? "17:30"} className="input w-28 py-1" aria-label={`${label} end`} />
                      <span className="mx-1 text-xs text-muted">and</span>
                      <input type="time" name={`s2_${d}`} defaultValue={shifts[1]?.starts ?? ""} className="input w-28 py-1" aria-label={`${label} second shift start`} />–
                      <input type="time" name={`e2_${d}`} defaultValue={shifts[1]?.ends ?? ""} className="input w-28 py-1" aria-label={`${label} second shift end`} />
                    </div>
                  </div>
                );
              })}
            </fieldset>
            <p className="text-xs text-muted">Use a second shift for split days, e.g. 09:00–13:00 and 14:00–18:00.</p>
            {manage && <Submit>Save hours</Submit>}
          </ActionForm>
        </Card>
        <Card title="Details">
          <ActionForm action={updateStaffAction} className="space-y-3">
            <input type="hidden" name="id" value={s.id} />
            <fieldset disabled={!manage} className="space-y-3">
              <input name="display_name" className="input" defaultValue={s.display_name} required aria-label="Name" />
              <input name="title" className="input" defaultValue={s.title ?? ""} placeholder="Job title" />
              <input name="email" type="email" className="input" defaultValue={s.email ?? ""} placeholder="Email" />
              <input name="phone" className="input" defaultValue={s.phone ?? ""} placeholder="Mobile" />
              <textarea name="bio" className="input" defaultValue={s.bio ?? ""} placeholder="Short bio for your booking page" />
              <select name="employment" className="input" defaultValue={s.employment}><option value="employed">Employed</option><option value="self_employed">Self-employed</option><option value="chair_rental">Chair rental</option></select>
              <div className="flex items-center gap-2"><input type="color" name="color" defaultValue={s.color} className="h-9 w-12 rounded border border-line" aria-label="Diary colour" /><span className="text-sm text-muted">Diary colour</span></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="bookable" defaultChecked={s.bookable} className="accent-[#0e6b6b]" /> Bookable online</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={s.active} className="accent-[#0e6b6b]" /> Active (shows in diary)</label>
            </fieldset>
            {manage && <Submit>Save</Submit>}
          </ActionForm>
        </Card>
        <Card title="Services they perform">
          <ActionForm action={saveStaffServicesAction} className="space-y-2">
            <input type="hidden" name="id" value={s.id} />
            <fieldset disabled={!manage} className="grid gap-1.5 sm:grid-cols-2">
              {services.map((sv) => <label key={sv.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="service" value={sv.id} defaultChecked={sv.on} className="accent-[#0e6b6b]" /> {sv.name}</label>)}
            </fieldset>
            {manage && <Submit>Save services</Submit>}
          </ActionForm>
        </Card>
        <Card title="Holidays & time off">
          {off.length === 0 ? <p className="text-sm text-muted">None booked. Add time off from the diary.</p> : (
            <ul className="space-y-2 text-sm">
              {off.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-2">
                  <span className="capitalize">{o.kind}</span>
                  <span className="text-muted">{fmtDateTime(o.starts_at, tz)} → {fmtDateTime(o.ends_at, tz)}</span>
                  <Badge tone={o.status === "approved" ? "green" : o.status === "requested" ? "amber" : "gray"}>{o.status}</Badge>
                  {manage && o.status === "requested" && (<>
                    <ActionForm action={reviewTimeOffAction}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="timeOffId" value={o.id} /><input type="hidden" name="decision" value="approved" /><Submit className="btn-secondary btn-sm">Approve</Submit></ActionForm>
                    <ActionForm action={reviewTimeOffAction}><input type="hidden" name="id" value={s.id} /><input type="hidden" name="timeOffId" value={o.id} /><input type="hidden" name="decision" value="declined" /><Submit className="btn-ghost btn-sm">Decline</Submit></ActionForm>
                  </>)}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
