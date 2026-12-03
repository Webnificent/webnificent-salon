import { DateTime } from "luxon";
import { requireSalon } from "@/salon/context";
import { exportCustomer } from "@/salon/customers";
import { audit } from "@/core/audit";

function csv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    let s = v == null ? "" : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join("; ") : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection guard
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const ctx = await requireSalon();
  const url = new URL(req.url);
  const from = url.searchParams.get("from") ?? DateTime.now().minus({ days: 30 }).toISODate()!;
  const to = url.searchParams.get("to") ?? DateTime.now().toISODate()!;
  const range = [DateTime.fromISO(from, { zone: ctx.salon.timezone }).startOf("day").toJSDate(), DateTime.fromISO(to, { zone: ctx.salon.timezone }).endOf("day").toJSDate()];
  let body = "";
  let name = `${ctx.salon.slug}-${kind}-${DateTime.now().toISODate()}.csv`;
  let type = "text/csv; charset=utf-8";

  if (kind === "customers" && ctx.can("customers.export")) {
    body = csv(await ctx.db(async (db) => {
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "export.customers" });
      return db.query(`SELECT first_name, last_name, email, phone, birthday, tags, accepts_email_marketing, accepts_sms_marketing, source, created_at
                         FROM customers WHERE anonymised_at IS NULL ORDER BY first_name, last_name`);
    }));
  } else if (kind === "customer" && ctx.can("customers.export")) {
    const id = url.searchParams.get("id") ?? "";
    const data = await ctx.db(async (db) => {
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "export.customer_sar", entityId: id });
      return exportCustomer(db, id);
    });
    body = JSON.stringify(data, null, 2);
    name = `client-data-${id}.json`;
    type = "application/json";
  } else if (kind === "appointments" && ctx.can("reports.view")) {
    body = csv(await ctx.db((db) => db.query(
      `SELECT a.ref, a.starts_at, a.status, a.source, trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) AS client,
              string_agg(i.service_name, '; ' ORDER BY i.sort) AS services, string_agg(DISTINCT s.display_name, '; ') AS staff,
              round((a.total_pence - a.discount_pence) / 100.0, 2) AS value_gbp
         FROM appointments a JOIN appointment_items i ON i.appointment_id = a.id JOIN staff s ON s.id = i.staff_id LEFT JOIN customers c ON c.id = a.customer_id
        WHERE a.starts_at BETWEEN $1 AND $2 GROUP BY a.id, c.first_name, c.last_name ORDER BY a.starts_at`, range)));
  } else if (kind === "payments" && ctx.can("reports.view")) {
    body = csv(await ctx.db((db) => db.query(
      `SELECT p.created_at, p.kind, p.method, p.status, round(p.amount_pence / 100.0, 2) AS amount_gbp, round(p.tip_pence / 100.0, 2) AS tip_gbp,
              a.ref AS appointment_ref, trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) AS client
         FROM payments p LEFT JOIN appointments a ON a.id = p.appointment_id LEFT JOIN customers c ON c.id = p.customer_id
        WHERE p.created_at BETWEEN $1 AND $2 ORDER BY p.created_at`, range)));
  } else {
    return new Response("Not allowed", { status: 403 });
  }
  return new Response(body, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
}
