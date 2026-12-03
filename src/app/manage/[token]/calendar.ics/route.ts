import { system } from "@/core/db";

const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/[\;,]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{36}$/.test(token)) return new Response("Not found", { status: 404 });
  const a = await system.maybe<{ ref: string; starts_at: Date; ends_at: Date; name: string; address: string | null; services: string }>(
    `SELECT a.ref, a.starts_at, a.ends_at, s.name, s.address, (SELECT string_agg(service_name, ', ' ORDER BY sort) FROM appointment_items WHERE appointment_id = a.id) AS services
       FROM appointments a JOIN salons s ON s.id = a.salon_id WHERE a.manage_token = $1`, [token]);
  if (!a) return new Response("Not found", { status: 404 });
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Webnificent//Booking//EN", "BEGIN:VEVENT",
    `UID:${a.ref}@webnificent`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(a.starts_at)}`, `DTEND:${fmt(a.ends_at)}`,
    `SUMMARY:${esc(`${a.services} at ${a.name}`)}`, a.address ? `LOCATION:${esc(a.address)}` : "", "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return new Response(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="${a.ref}.ics"` } });
}
