import { DateTime } from "luxon";

export const dt = (d: Date | string | number, tz: string) =>
  (typeof d === "string" ? DateTime.fromISO(d, { zone: tz }) : DateTime.fromMillis(new Date(d).getTime(), { zone: tz }));

/** Start of the given local calendar date (YYYY-MM-DD) in the salon's timezone. */
export function dayStart(date: string, tz: string) {
  const d = DateTime.fromISO(date, { zone: tz }).startOf("day");
  if (!d.isValid) throw new Error("Invalid date");
  return d;
}

/** "09:30" or "09:30:00" on a given local day -> epoch ms. DST-safe. */
export function atTime(day: DateTime, time: string) {
  const [h, m] = time.split(":").map(Number);
  return day.set({ hour: h, minute: m, second: 0, millisecond: 0 }).toMillis();
}

export function todayIn(tz: string) {
  return DateTime.now().setZone(tz).toISODate()!;
}

export function fmtTime(d: Date | string | number, tz: string) {
  return dt(d, tz).toFormat("HH:mm");
}
export function fmtDate(d: Date | string | number, tz: string) {
  return dt(d, tz).toFormat("ccc d LLL yyyy");
}
export function fmtDateTime(d: Date | string | number, tz: string) {
  return dt(d, tz).toFormat("ccc d LLL yyyy, HH:mm");
}

export function money(pence: number, currency = "GBP") {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(pence / 100);
}

export function minutesLabel(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}
