import { system } from "@/core/db";
import { salonBySlug } from "@/core/tenancy/resolve";
import { availableSlots } from "@/salon/booking";
import { rateLimit } from "@/core/ratelimit";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0] ?? "local";
  if (!rateLimit(`slots:${ip}`, 120, 60_000)) return Response.json({ error: "Too many requests" }, { status: 429 });
  const salon = await salonBySlug(slug);
  if (!salon) return Response.json({ error: "Not found" }, { status: 404 });
  const url = new URL(req.url);
  const serviceIds = (url.searchParams.get("services") ?? "").split(",").filter(Boolean);
  const staffId = url.searchParams.get("staff") || null;
  const date = url.searchParams.get("date") ?? "";
  let exclude: string | undefined;
  const manage = url.searchParams.get("manage");
  if (manage && /^[0-9a-f]{36}$/.test(manage)) {
    const a = await system.maybe<{ id: string }>(`SELECT id FROM appointments WHERE manage_token = $1 AND salon_id = $2`, [manage, salon.id]);
    exclude = a?.id;
  }
  try {
    const slots = await availableSlots(salon.id, { date, serviceIds, staffId }, exclude);
    const names = await system.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE salon_id = $1`, [salon.id]);
    const nm = new Map(names.map((n) => [n.id, n.display_name]));
    return Response.json(
      { slots: slots.map((s) => ({ start: s.start, end: s.end, staff: [...new Set(s.items.map((i) => nm.get(i.staffId) ?? ""))] })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
}
