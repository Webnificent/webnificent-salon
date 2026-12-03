import Link from "next/link";
import { DateTime } from "luxon";
import { Diary } from "@/components/Diary";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, STATUS_TONE } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { loadDiary } from "@/salon/diary";
import { STATUS_LABEL, type Status } from "@/salon/appointments";
import { addTimeOffAction, moveAppointmentAction } from "../appointments/actions";

export const metadata = { title: "Diary" };

type SP = { date?: string; view?: string; staff?: string };

export default async function DiaryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  const tz = ctx.salon.timezone;
  const today = DateTime.now().setZone(tz).toISODate()!;
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;
  const view = (["day", "week", "month", "agenda"].includes(sp.view ?? "") ? sp.view : "day") as "day" | "week" | "month" | "agenda";
  const d = DateTime.fromISO(date, { zone: tz });

  const allStaff = await ctx.db((db) => db.query<{ id: string; display_name: string; color: string }>(
    `SELECT id, display_name, color FROM staff WHERE active ORDER BY sort, display_name`));
  // staff who can only see their own diary would use diary.view_all = false; all roles currently can view all
  let staffId = sp.staff && allStaff.some((s) => s.id === sp.staff) ? sp.staff : null;
  if (view === "week" && !staffId) staffId = ctx.staffId ?? allStaff[0]?.id ?? null;

  let from: DateTime, to: DateTime;
  if (view === "day") { from = d.startOf("day"); to = from.plus({ days: 1 }); }
  else if (view === "week") { from = d.startOf("week"); to = from.plus({ weeks: 1 }); }
  else if (view === "month") { from = d.startOf("month").startOf("week"); to = d.endOf("month").endOf("week").plus({ milliseconds: 1 }); }
  else { from = d.startOf("day"); to = from.plus({ days: 14 }); }

  const data = await ctx.db((db) => loadDiary(db, from.toJSDate(), to.toJSDate(), { staffId: view === "day" ? staffId : staffId, includeCancelled: view === "agenda" }));

  const step = view === "day" ? { days: 1 } : view === "week" ? { weeks: 1 } : view === "month" ? { months: 1 } : { weeks: 2 };
  const q = (o: Partial<SP>) => {
    const p = new URLSearchParams({ date, view, ...(staffId ? { staff: staffId } : {}), ...o } as Record<string, string>);
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    return `/app/diary?${p}`;
  };
  const title = view === "day" ? d.toFormat("cccc d LLLL yyyy")
    : view === "week" ? `${from.toFormat("d LLL")} – ${to.minus({ days: 1 }).toFormat("d LLL yyyy")}`
    : view === "month" ? d.toFormat("LLLL yyyy") : `From ${d.toFormat("d LLL yyyy")}`;

  const columns = view === "day"
    ? data.staff.map((s) => ({ key: s.id, label: s.display_name, staffId: s.id, date, color: s.color }))
    : Array.from({ length: 7 }, (_, i) => {
        const day = from.plus({ days: i });
        return { key: day.toISODate()!, label: day.toFormat("ccc d"), sub: day.toFormat("LLL"), staffId: staffId!, date: day.toISODate()! };
      });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={q({ date: d.minus(step).toISODate()! })} className="btn-secondary btn-sm" aria-label="Previous">‹</Link>
          <Link href={q({ date: today })} className="btn-secondary btn-sm">Today</Link>
          <Link href={q({ date: d.plus(step).toISODate()! })} className="btn-secondary btn-sm" aria-label="Next">›</Link>
          <h1 className="ml-2 text-lg font-bold sm:text-xl">{title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form action="/app/diary" className="flex items-center gap-2">
            <input type="hidden" name="view" value={view} />
            <input type="date" name="date" defaultValue={date} className="input w-auto py-1.5" aria-label="Go to date" />
            <select name="staff" defaultValue={staffId ?? ""} className="input w-auto py-1.5" aria-label="Team member">
              {view !== "week" && <option value="">All team</option>}
              {allStaff.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
            </select>
            <button className="btn-secondary btn-sm">Go</button>
          </form>
          <div className="flex rounded-lg border border-line bg-white p-0.5">
            {(["day", "week", "month", "agenda"] as const).map((v) => (
              <Link key={v} href={q({ view: v })} className={`rounded-md px-3 py-1 text-xs font-semibold capitalize ${v === view ? "bg-brand text-white" : "text-muted hover:text-ink"}`}>{v}</Link>
            ))}
          </div>
          <Link href={`/app/appointments/new?date=${date}${staffId ? `&staff=${staffId}` : ""}`} className="btn-primary btn-sm">+ New appointment</Link>
        </div>
      </div>

      {(view === "day" || view === "week") && (
        data.staff.length === 0 ? <p className="text-sm text-muted">Add a team member to start using the diary.</p> :
        <Diary
          tz={tz} columns={columns} items={data.items} off={data.off} hours={data.hours} open={data.open} staff={allStaff}
          canManageAll={ctx.can("diary.manage_all")} ownStaffId={ctx.staffId} move={moveAppointmentAction}
        />
      )}

      {view === "month" && (
        <div className="card overflow-hidden">
          <div className="grid grid-cols-7 border-b border-line bg-canvas text-center text-xs font-semibold text-muted">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => <div key={x} className="py-2">{x}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: Math.round(to.diff(from, "days").days) }, (_, i) => {
              const day = from.plus({ days: i });
              const iso = day.toISODate()!;
              const dayItems = data.items.filter((it) => DateTime.fromISO(it.starts_at, { zone: tz }).toISODate() === iso);
              const appts = [...new Map(dayItems.map((x) => [x.appointment_id, x])).values()];
              return (
                <Link key={iso} href={q({ view: "day", date: iso })}
                  className={`min-h-24 border-b border-r border-line p-1.5 text-xs hover:bg-canvas ${day.month !== d.month ? "bg-canvas/60 text-muted" : ""}`}>
                  <div className={`mb-1 font-semibold ${iso === today ? "inline-grid h-5 w-5 place-items-center rounded-full bg-accent text-white" : ""}`}>{day.day}</div>
                  {appts.slice(0, 3).map((a) => (
                    <div key={a.appointment_id} className="truncate">{DateTime.fromISO(a.starts_at, { zone: tz }).toFormat("HH:mm")} {a.customer_name ?? "Walk-in"}</div>
                  ))}
                  {appts.length > 3 && <div className="text-muted">+{appts.length - 3} more</div>}
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {view === "agenda" && (
        <div className="space-y-4">
          {Array.from({ length: 14 }, (_, i) => from.plus({ days: i })).map((day) => {
            const iso = day.toISODate()!;
            const list = [...new Map(data.items.filter((it) => DateTime.fromISO(it.starts_at, { zone: tz }).toISODate() === iso).map((x) => [x.appointment_id + x.staff_id, x])).values()];
            if (!list.length) return null;
            return (
              <div key={iso} className="card">
                <div className="border-b border-line px-4 py-2 text-sm font-semibold">{day.toFormat("cccc d LLLL")}</div>
                <ul>
                  {list.map((it) => (
                    <li key={it.id} className="border-b border-line/60 last:border-0">
                      <Link href={`/app/appointments/${it.appointment_id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm hover:bg-canvas">
                        <span className="w-12 font-mono text-xs">{DateTime.fromISO(it.starts_at, { zone: tz }).toFormat("HH:mm")}</span>
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: allStaff.find((s) => s.id === it.staff_id)?.color }} />
                        <span className="font-medium">{it.customer_name ?? "Walk-in"}</span>
                        <span className="text-muted">{it.service_name} · {allStaff.find((s) => s.id === it.staff_id)?.display_name}</span>
                        <span className="ml-auto"><Badge tone={STATUS_TONE[it.status]}>{STATUS_LABEL[it.status as Status]}</Badge></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {data.items.length === 0 && <p className="text-sm text-muted">No appointments in the next two weeks.</p>}
        </div>
      )}

      <details className="card mt-4">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Block time, add a break or holiday</summary>
        <ActionForm action={addTimeOffAction} resetOnSuccess className="grid gap-3 border-t border-line p-4 sm:grid-cols-3 lg:grid-cols-7">
          <select name="staffId" className="input" defaultValue={ctx.staffId ?? allStaff[0]?.id} aria-label="Team member">
            {allStaff.filter((s) => ctx.can("staff.manage") || s.id === ctx.staffId).map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
          </select>
          <select name="kind" className="input" aria-label="Type">
            <option value="break">Break</option><option value="blocked">Blocked time</option><option value="holiday">Holiday</option>
            <option value="sick">Sickness</option><option value="training">Training</option>
          </select>
          <input type="date" name="date" defaultValue={date} className="input" aria-label="Start date" required />
          <input type="time" name="from" defaultValue="13:00" className="input" aria-label="From" required />
          <input type="date" name="endDate" defaultValue={date} className="input" aria-label="End date" />
          <input type="time" name="to" defaultValue="13:30" className="input" aria-label="To" required />
          <input name="reason" placeholder="Note (optional)" className="input" />
          <div className="sm:col-span-3 lg:col-span-7"><Submit>Add to diary</Submit></div>
        </ActionForm>
      </details>
      <p className="mt-3 text-xs text-muted">Tip: drag appointments to move them, or click an empty slot to book. Striped areas show colour processing time, when the stylist is free for another client.</p>
    </div>
  );
}
