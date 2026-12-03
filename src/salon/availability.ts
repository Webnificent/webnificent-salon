import type { Db } from "@/core/db";
import { atTime, dayStart } from "./time";

/** [start, end) in epoch milliseconds */
export type Interval = [number, number];

export type ServiceTiming = {
  id: string;
  name: string;
  active_min: number;
  processing_min: number;
  finish_min: number;
  buffer_min: number;
  price_pence: number;
  vat_rate_bp: number;
  /** staffId -> overrides (null = use service defaults). Only listed staff can perform it. */
  staff: Map<string, { price_pence: number | null; active_min: number | null }>;
};

export type PlannedItem = {
  serviceId: string;
  serviceName: string;
  staffId: string;
  start: number;
  end: number; // client leaves this service (excludes buffer)
  busy: Interval[]; // staff busy segments (processing time excluded, buffer included)
  active_min: number;
  processing_min: number;
  finish_min: number;
  buffer_min: number;
  price_pence: number;
  vat_rate_bp: number;
};

export type Slot = { start: number; end: number; items: PlannedItem[] };

const MIN = 60_000;

export function overlaps(a: Interval, b: Interval) {
  return a[0] < b[1] && b[0] < a[1];
}

/** Staff busy segments for one service performed from `start`. */
export function busySegments(start: number, t: { active_min: number; processing_min: number; finish_min: number; buffer_min: number }): Interval[] {
  const a = start + t.active_min * MIN;
  const segs: Interval[] = [[start, a]];
  const tail = t.finish_min + t.buffer_min;
  if (tail > 0) {
    const s2 = a + t.processing_min * MIN;
    segs.push([s2, s2 + tail * MIN]);
  } else if (t.processing_min > 0) {
    // nothing after processing: staff is free while it processes
  }
  // merge if processing is zero
  if (segs.length === 2 && segs[0][1] === segs[1][0]) return [[segs[0][0], segs[1][1]]];
  return segs;
}

export type PlanInput = {
  services: ServiceTiming[];
  /** Preferred staff for every service ("any" if null). Falls back to anyone for services they can't do. */
  preferredStaffId: string | null;
  /** strict: preferred staff must do every service, else no slot */
  strictPreference?: boolean;
  /** working windows per staff for the day (already intersected with opening hours) */
  working: Map<string, Interval[]>;
  /** existing busy ranges and time off per staff */
  busy: Map<string, Interval[]>;
  /** candidate start times */
  candidates: number[];
  /** booked minutes per staff that day (for fair distribution when "any") */
  load?: Map<string, number>;
};

function fits(staffId: string, segs: Interval[], whole: Interval, input: PlanInput, extra: Interval[]) {
  const win = input.working.get(staffId) ?? [];
  if (!win.some((w) => whole[0] >= w[0] && whole[1] <= w[1])) return false;
  const busy = input.busy.get(staffId) ?? [];
  for (const s of segs) {
    if (busy.some((b) => overlaps(s, b))) return false;
    if (extra.some((b) => overlaps(s, b))) return false;
  }
  return true;
}

/** Try to schedule the services back-to-back starting at `start`. */
export function planAt(start: number, input: PlanInput): Slot | null {
  let cursor = start;
  const items: PlannedItem[] = [];
  const temp = new Map<string, Interval[]>();
  for (const svc of input.services) {
    const qualified = [...svc.staff.keys()];
    let order: string[];
    if (input.preferredStaffId && qualified.includes(input.preferredStaffId)) {
      order = [input.preferredStaffId];
      if (!input.strictPreference) order.push(...qualified.filter((s) => s !== input.preferredStaffId));
    } else if (input.preferredStaffId && input.strictPreference) {
      return null;
    } else {
      // prefer staff already used in this booking, then least loaded
      const used = new Set(items.map((i) => i.staffId));
      order = [...qualified].sort((a, b) => {
        const ua = used.has(a) ? 0 : 1, ub = used.has(b) ? 0 : 1;
        if (ua !== ub) return ua - ub;
        return (input.load?.get(a) ?? 0) - (input.load?.get(b) ?? 0);
      });
    }
    let placed: PlannedItem | null = null;
    for (const staffId of order) {
      const ov = svc.staff.get(staffId);
      const t = {
        active_min: ov?.active_min ?? svc.active_min,
        processing_min: svc.processing_min,
        finish_min: svc.finish_min,
        buffer_min: svc.buffer_min,
      };
      const clientEnd = cursor + (t.active_min + t.processing_min + t.finish_min) * MIN;
      const whole: Interval = [cursor, clientEnd + t.buffer_min * MIN];
      const segs = busySegments(cursor, t);
      if (!fits(staffId, segs, whole, input, temp.get(staffId) ?? [])) continue;
      placed = {
        serviceId: svc.id, serviceName: svc.name, staffId, start: cursor, end: clientEnd, busy: segs, ...t,
        price_pence: ov?.price_pence ?? svc.price_pence, vat_rate_bp: svc.vat_rate_bp,
      };
      temp.set(staffId, [...(temp.get(staffId) ?? []), ...segs]);
      break;
    }
    if (!placed) return null;
    items.push(placed);
    cursor = placed.end;
  }
  return { start, end: cursor, items };
}

export function computeSlots(input: PlanInput): Slot[] {
  const out: Slot[] = [];
  for (const c of input.candidates) {
    const s = planAt(c, input);
    if (s) out.push(s);
  }
  return out;
}

// ------------------------------------------------------------------ database loader

export type DayContext = {
  services: ServiceTiming[];
  working: Map<string, Interval[]>;
  busy: Map<string, Interval[]>;
  load: Map<string, number>;
  open: Interval[];
};

/**
 * Load everything needed to plan on one local date. Must be called inside withTenant(), so every
 * query is confined to the salon by RLS.
 */
export async function loadDay(
  db: Db,
  opts: { date: string; tz: string; serviceIds: string[]; onlineOnly: boolean; excludeAppointmentId?: string },
): Promise<DayContext> {
  const day = dayStart(opts.date, opts.tz);
  const weekday = day.weekday; // 1..7
  const from = day.toMillis();
  const to = day.plus({ days: 1 }).toMillis();

  const svcRows = await db.query<Omit<ServiceTiming, "staff"> & { online_bookable: boolean; active: boolean }>(
    `SELECT id, name, active_min, processing_min, finish_min, buffer_min, price_pence, vat_rate_bp, online_bookable, active
       FROM services WHERE id = ANY($1::uuid[])`, [opts.serviceIds],
  );
  const byId = new Map(svcRows.map((s) => [s.id, s]));
  const services: ServiceTiming[] = [];
  for (const id of opts.serviceIds) {
    const s = byId.get(id);
    if (!s || !s.active || (opts.onlineOnly && !s.online_bookable)) throw new Error("SERVICE_UNAVAILABLE");
    services.push({ ...s, staff: new Map() });
  }
  const links = await db.query<{ staff_id: string; service_id: string; price_pence: number | null; active_min: number | null }>(
    `SELECT ss.staff_id, ss.service_id, ss.price_pence, ss.active_min FROM staff_services ss
       JOIN staff st ON st.id = ss.staff_id AND st.active AND ($2::boolean = false OR st.bookable)
      WHERE ss.service_id = ANY($1::uuid[])`, [opts.serviceIds, opts.onlineOnly],
  );
  for (const l of links) {
    for (const s of services) if (s.id === l.service_id) s.staff.set(l.staff_id, { price_pence: l.price_pence, active_min: l.active_min });
  }
  const staffIds = [...new Set(links.map((l) => l.staff_id))];

  const openRows = await db.query<{ opens: string; closes: string }>(
    `SELECT opens::text, closes::text FROM opening_hours oh JOIN locations l ON l.id = oh.location_id AND l.active WHERE weekday = $1`, [weekday],
  );
  const open: Interval[] = openRows.map((r) => [atTime(day, r.opens), atTime(day, r.closes)]);

  const hours = await db.query<{ staff_id: string; starts: string; ends: string }>(
    `SELECT staff_id, starts::text, ends::text FROM staff_hours WHERE weekday = $1 AND staff_id = ANY($2::uuid[])`, [weekday, staffIds],
  );
  const working = new Map<string, Interval[]>();
  for (const h of hours) {
    const w: Interval = [atTime(day, h.starts), atTime(day, h.ends)];
    // intersect with opening hours (online booking never offers times the salon is closed)
    for (const o of open) {
      const s = Math.max(w[0], o[0]), e = Math.min(w[1], o[1]);
      if (e > s) working.set(h.staff_id, [...(working.get(h.staff_id) ?? []), [s, e]]);
    }
  }

  const busy = new Map<string, Interval[]>();
  const load = new Map<string, number>();
  const busyRows = await db.query<{ staff_id: string; s: Date; e: Date }>(
    `SELECT b.staff_id, lower(b.during) AS s, upper(b.during) AS e FROM staff_busy b
       JOIN appointment_items i ON i.id = b.item_id
      WHERE b.staff_id = ANY($1::uuid[]) AND b.during && tstzrange($2, $3)
        AND ($4::uuid IS NULL OR i.appointment_id <> $4::uuid)`,
    [staffIds, new Date(from), new Date(to), opts.excludeAppointmentId ?? null],
  );
  for (const b of busyRows) {
    const iv: Interval = [b.s.getTime(), b.e.getTime()];
    busy.set(b.staff_id, [...(busy.get(b.staff_id) ?? []), iv]);
    load.set(b.staff_id, (load.get(b.staff_id) ?? 0) + (iv[1] - iv[0]) / MIN);
  }
  const off = await db.query<{ staff_id: string; starts_at: Date; ends_at: Date }>(
    `SELECT staff_id, starts_at, ends_at FROM staff_time_off
      WHERE status = 'approved' AND staff_id = ANY($1::uuid[]) AND starts_at < $3 AND ends_at > $2`,
    [staffIds, new Date(from), new Date(to)],
  );
  for (const o of off) busy.set(o.staff_id, [...(busy.get(o.staff_id) ?? []), [o.starts_at.getTime(), o.ends_at.getTime()]]);

  return { services, working, busy, load, open };
}

export function candidateStarts(open: Interval[], stepMin: number, earliest: number) {
  const out: number[] = [];
  for (const [s, e] of open) {
    for (let t = s; t < e; t += stepMin * MIN) if (t >= earliest) out.push(t);
  }
  return out;
}
