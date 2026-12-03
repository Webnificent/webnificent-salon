import type { Db } from "@/core/db";

export type DiaryItem = {
  id: string; appointment_id: string; staff_id: string; service_name: string; starts_at: string; ends_at: string;
  active_min: number; processing_min: number; finish_min: number; status: string; ref: string; source: string;
  appt_start: string; customer_name: string | null; customer_id: string | null; has_notes: boolean; is_new: boolean;
};
export type DiaryStaff = { id: string; display_name: string; color: string };
export type DiaryOff = { id: string; staff_id: string; kind: string; starts_at: string; ends_at: string; reason: string | null };

export async function loadDiary(db: Db, from: Date, to: Date, opts: { staffId?: string | null; includeCancelled?: boolean }) {
  const staff = await db.query<DiaryStaff>(
    `SELECT id, display_name, color FROM staff WHERE active AND ($1::uuid IS NULL OR id = $1) ORDER BY sort, display_name`, [opts.staffId ?? null],
  );
  const items = await db.query<DiaryItem>(
    `SELECT i.id, i.appointment_id, i.staff_id, i.service_name, i.starts_at, i.ends_at, i.active_min, i.processing_min, i.finish_min,
            a.status, a.ref, a.source, a.starts_at AS appt_start, c.id AS customer_id,
            NULLIF(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')), '') AS customer_name,
            (a.notes IS NOT NULL OR a.customer_notes IS NOT NULL OR c.allergies IS NOT NULL) AS has_notes,
            NOT EXISTS (SELECT 1 FROM appointments p WHERE p.customer_id = a.customer_id AND p.status = 'completed' AND p.starts_at < a.starts_at) AS is_new
       FROM appointment_items i
       JOIN appointments a ON a.id = i.appointment_id
       LEFT JOIN customers c ON c.id = a.customer_id
      WHERE i.starts_at < $2 AND i.ends_at > $1
        AND ($3::uuid IS NULL OR i.staff_id = $3)
        AND ($4::boolean OR a.status NOT IN ('cancelled'))
      ORDER BY i.starts_at`,
    [from, to, opts.staffId ?? null, opts.includeCancelled ?? false],
  );
  const off = await db.query<DiaryOff>(
    `SELECT id, staff_id, kind, starts_at, ends_at, reason FROM staff_time_off
      WHERE status = 'approved' AND starts_at < $2 AND ends_at > $1 AND ($3::uuid IS NULL OR staff_id = $3)`,
    [from, to, opts.staffId ?? null],
  );
  const hours = await db.query<{ staff_id: string; weekday: number; starts: string; ends: string }>(
    `SELECT staff_id, weekday, to_char(starts,'HH24:MI') AS starts, to_char(ends,'HH24:MI') AS ends FROM staff_hours`,
  );
  const open = await db.query<{ weekday: number; opens: string; closes: string }>(
    `SELECT weekday, to_char(opens,'HH24:MI') AS opens, to_char(closes,'HH24:MI') AS closes FROM opening_hours`,
  );
  // serialise dates to ISO strings for client components
  const iso = <T extends Record<string, unknown>>(rows: T[], keys: string[]) =>
    rows.map((r) => { const o: Record<string, unknown> = { ...r }; for (const k of keys) if (o[k] instanceof Date) o[k] = (o[k] as Date).toISOString(); return o as T; });
  return {
    staff,
    items: iso(items, ["starts_at", "ends_at", "appt_start"]),
    off: iso(off, ["starts_at", "ends_at"]),
    hours,
    open,
  };
}
