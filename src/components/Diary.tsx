"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { DateTime } from "luxon";
import type { DiaryItem, DiaryOff, DiaryStaff } from "@/salon/diary";
import type { ActionState } from "@/core/action";

type Column = { key: string; label: string; sub?: string; staffId: string; date: string; color?: string };

type Props = {
  tz: string;
  columns: Column[];
  items: DiaryItem[];
  off: DiaryOff[];
  hours: { staff_id: string; weekday: number; starts: string; ends: string }[];
  open: { weekday: number; opens: string; closes: string }[];
  staff: DiaryStaff[];
  canManageAll: boolean;
  ownStaffId: string | null;
  move: (id: string, newStart: number, fromStaff: string | null, toStaff: string | null) => Promise<ActionState>;
};

const PX = 1.4; // pixels per minute
const SNAP = 15;

const STATUS_STYLE: Record<string, string> = {
  pending_payment: "bg-amber-50 border-amber-300",
  booked: "bg-sky-50 border-sky-200",
  confirmed: "bg-teal-50 border-teal-200",
  arrived: "bg-violet-50 border-violet-300",
  in_progress: "bg-violet-100 border-violet-300",
  completed: "bg-emerald-50 border-emerald-200",
  no_show: "bg-red-50 border-red-200 opacity-70",
  cancelled: "bg-gray-50 border-gray-200 opacity-50 line-through",
};

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

export function Diary(props: Props) {
  const { tz, columns, items, off, hours, open, staff } = props;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<{ col: string; min: number } | null>(null);
  const staffColor = useMemo(() => new Map(staff.map((s) => [s.id, s.color])), [staff]);

  // visible time range
  const { startMin, endMin } = useMemo(() => {
    let s = 8 * 60, e = 19 * 60;
    if (open.length) { s = Math.min(...open.map((o) => toMin(o.opens))); e = Math.max(...open.map((o) => toMin(o.closes))); }
    for (const it of items) {
      const a = DateTime.fromISO(it.starts_at, { zone: tz }); const b = DateTime.fromISO(it.ends_at, { zone: tz });
      s = Math.min(s, a.hour * 60 + a.minute); e = Math.max(e, b.hour * 60 + b.minute + (b.day !== a.day ? 24 * 60 : 0));
    }
    s = Math.max(0, Math.floor((s - 30) / 60) * 60); e = Math.min(24 * 60, Math.ceil((e + 30) / 60) * 60);
    return { startMin: s, endMin: e };
  }, [open, items, tz]);
  const height = (endMin - startMin) * PX;

  const localMin = (iso: string) => { const d = DateTime.fromISO(iso, { zone: tz }); return d.hour * 60 + d.minute; };
  const localDate = (iso: string) => DateTime.fromISO(iso, { zone: tz }).toISODate()!;
  const colStartMs = (date: string, min: number) => DateTime.fromISO(date, { zone: tz }).startOf("day").plus({ minutes: min }).toMillis();

  const canDrag = (it: DiaryItem) =>
    !["cancelled", "no_show", "completed"].includes(it.status) && (props.canManageAll || it.staff_id === props.ownStaffId);

  function minutesFromEvent(e: React.MouseEvent<HTMLDivElement> | React.DragEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const raw = (e.clientY - rect.top) / PX + startMin;
    return Math.max(startMin, Math.min(endMin - SNAP, Math.floor(raw / SNAP) * SNAP));
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>, col: Column) {
    e.preventDefault();
    setHover(null);
    const data = e.dataTransfer.getData("application/x-wn-item");
    if (!data) return;
    const d = JSON.parse(data) as { appointmentId: string; itemStart: number; apptStart: number; staffId: string; grabOffset: number };
    const min = Math.floor((minutesFromEvent(e) - d.grabOffset) / SNAP) * SNAP;
    const newItemStart = colStartMs(col.date, min);
    const newApptStart = d.apptStart + (newItemStart - d.itemStart);
    if (newApptStart === d.apptStart && col.staffId === d.staffId) return;
    start(async () => {
      const r = await props.move(d.appointmentId, newApptStart, d.staffId, col.staffId !== d.staffId ? col.staffId : null);
      setError(r?.error ?? null);
      router.refresh();
    });
  }

  const nowLocal = DateTime.now().setZone(tz);
  const nowMin = nowLocal.hour * 60 + nowLocal.minute;
  const today = nowLocal.toISODate();

  const hoursFor = (col: Column) => {
    const wd = DateTime.fromISO(col.date, { zone: tz }).weekday;
    return hours.filter((h) => h.staff_id === col.staffId && h.weekday === wd).map((h) => [toMin(h.starts), toMin(h.ends)] as const);
  };

  return (
    <div className="card overflow-hidden">
      {error && (
        <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}<button className="text-xs underline" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
      <div className={`overflow-x-auto ${pending ? "opacity-70" : ""}`}>
        <div className="flex min-w-fit">
          {/* time gutter */}
          <div className="sticky left-0 z-20 w-14 shrink-0 border-r border-line bg-white">
            <div className="h-12 border-b border-line" />
            <div className="relative" style={{ height }}>
              {Array.from({ length: (endMin - startMin) / 60 + 1 }, (_, i) => startMin + i * 60).map((m) => (
                <div key={m} className="absolute right-1 -translate-y-2 text-[11px] text-muted" style={{ top: (m - startMin) * PX }}>
                  {String(Math.floor(m / 60)).padStart(2, "0")}:00
                </div>
              ))}
            </div>
          </div>
          {columns.map((col) => {
            const colItems = items.filter((it) => it.staff_id === col.staffId && localDate(it.starts_at) === col.date);
            const colOff = off.filter((o) => o.staff_id === col.staffId && localDate(o.starts_at) <= col.date && localDate(o.ends_at)! >= col.date);
            const shifts = hoursFor(col);
            return (
              <div key={col.key} className="w-44 shrink-0 border-r border-line last:border-r-0 sm:w-52 md:flex-1 md:min-w-44">
                <div className="sticky top-0 z-10 flex h-12 flex-col justify-center border-b border-line bg-white px-2 text-center">
                  <div className="flex items-center justify-center gap-1.5 text-sm font-semibold">
                    {col.color && <span className="h-2.5 w-2.5 rounded-full" style={{ background: col.color }} />}
                    <span className="truncate">{col.label}</span>
                  </div>
                  {col.sub && <div className="text-[11px] text-muted">{col.sub}</div>}
                </div>
                <div
                  className="relative cursor-pointer"
                  style={{
                    height,
                    backgroundImage: `repeating-linear-gradient(to bottom, #efedf2 0, #efedf2 1px, transparent 1px, transparent ${60 * PX}px), repeating-linear-gradient(to bottom, #f7f6f9 0, #f7f6f9 1px, transparent 1px, transparent ${15 * PX}px)`,
                  }}
                  onDragOver={(e) => { e.preventDefault(); setHover({ col: col.key, min: minutesFromEvent(e) }); }}
                  onDragLeave={() => setHover(null)}
                  onDrop={(e) => onDrop(e, col)}
                  onClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const min = minutesFromEvent(e);
                    const time = `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
                    router.push(`/app/appointments/new?staff=${col.staffId}&date=${col.date}&time=${time}`);
                  }}
                >
                  {/* not-working shading */}
                  {(() => {
                    const blocks: [number, number][] = [];
                    let cur = startMin;
                    for (const [s, e] of [...shifts].sort((a, b) => a[0] - b[0])) { if (s > cur) blocks.push([cur, s]); cur = Math.max(cur, e); }
                    if (cur < endMin) blocks.push([cur, endMin]);
                    return blocks.map(([s, e]) => (
                      <div key={s} className="pointer-events-none absolute inset-x-0 bg-gray-100/80" style={{ top: (s - startMin) * PX, height: (e - s) * PX }} />
                    ));
                  })()}
                  {colOff.map((o) => {
                    const s = localDate(o.starts_at) < col.date ? 0 : localMin(o.starts_at);
                    const e = localDate(o.ends_at)! > col.date ? 24 * 60 : localMin(o.ends_at);
                    const top = Math.max(s, startMin), bottom = Math.min(e, endMin);
                    if (bottom <= top) return null;
                    return (
                      <div key={o.id} className="pointer-events-none absolute inset-x-1 rounded-md border border-dashed border-gray-300 bg-[repeating-linear-gradient(45deg,#f3f4f6,#f3f4f6_6px,#e5e7eb_6px,#e5e7eb_12px)] px-2 py-1 text-[11px] font-medium capitalize text-gray-600"
                        style={{ top: (top - startMin) * PX, height: (bottom - top) * PX }}>
                        {o.kind}{o.reason ? ` · ${o.reason}` : ""}
                      </div>
                    );
                  })}
                  {hover?.col === col.key && (
                    <div className="pointer-events-none absolute inset-x-0 border-t-2 border-brand" style={{ top: (hover.min - startMin) * PX }} />
                  )}
                  {col.date === today && nowMin >= startMin && nowMin <= endMin && (
                    <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-accent" style={{ top: (nowMin - startMin) * PX }}>
                      <span className="absolute -left-1 -top-1.5 h-3 w-3 rounded-full bg-accent" />
                    </div>
                  )}
                  {colItems.map((it) => {
                    const s = localMin(it.starts_at);
                    const e = Math.max(localMin(it.ends_at), s + 10);
                    const draggable = canDrag(it);
                    const color = staffColor.get(it.staff_id) ?? "#0e6b6b";
                    return (
                      <Link
                        key={it.id}
                        href={`/app/appointments/${it.appointment_id}`}
                        draggable={draggable}
                        onDragStart={(ev) => {
                          const rect = ev.currentTarget.getBoundingClientRect();
                          const grabOffset = Math.floor((ev.clientY - rect.top) / PX / SNAP) * SNAP;
                          ev.dataTransfer.setData("application/x-wn-item", JSON.stringify({
                            appointmentId: it.appointment_id, itemStart: Date.parse(it.starts_at), apptStart: Date.parse(it.appt_start), staffId: it.staff_id, grabOffset,
                          }));
                          ev.dataTransfer.effectAllowed = "move";
                        }}
                        className={`absolute inset-x-1 z-[5] overflow-hidden rounded-md border border-l-4 px-1.5 py-1 text-[11px] leading-tight shadow-sm transition hover:z-20 hover:shadow-md ${STATUS_STYLE[it.status] ?? ""} ${draggable ? "cursor-grab active:cursor-grabbing" : ""}`}
                        style={{ top: (s - startMin) * PX, height: (e - s) * PX - 1, borderLeftColor: color }}
                        title={`${it.customer_name ?? "Walk-in"} – ${it.service_name}`}
                      >
                        {it.processing_min > 0 && (
                          <span className="pointer-events-none absolute inset-x-0 bg-[repeating-linear-gradient(135deg,transparent,transparent_4px,rgba(0,0,0,.06)_4px,rgba(0,0,0,.06)_8px)]"
                            style={{ top: it.active_min * PX, height: it.processing_min * PX }} aria-hidden />
                        )}
                        <span className="relative block font-semibold">
                          {DateTime.fromISO(it.starts_at, { zone: tz }).toFormat("HH:mm")} {it.customer_name ?? "Walk-in"}
                          {it.is_new && it.customer_id && <span className="ml-1 rounded bg-accent px-1 text-[9px] font-bold text-white">NEW</span>}
                          {it.has_notes && <span className="ml-1" title="Has notes">✎</span>}
                        </span>
                        <span className="relative block truncate text-muted">{it.service_name}</span>
                        {it.status === "pending_payment" && <span className="relative block text-amber-700">Awaiting deposit</span>}
                        {it.processing_min > 0 && (e - s) * PX > 60 && <span className="relative block text-[10px] text-muted">Processing {it.processing_min}m</span>}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
