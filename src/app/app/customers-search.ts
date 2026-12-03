"use server";

import { requireSalon } from "@/salon/context";

export async function searchCustomersAction(q: string) {
  const ctx = await requireSalon();
  if (!ctx.can("customers.view")) return [];
  const term = q.trim();
  if (term.length < 2) return [];
  return ctx.db((db) => db.query<{ id: string; name: string; email: string | null; phone: string | null }>(
    `SELECT id, trim(first_name || ' ' || last_name) AS name, email, phone FROM customers
      WHERE anonymised_at IS NULL AND (
        lower(first_name || ' ' || last_name) LIKE '%' || lower($1) || '%' OR email ILIKE '%' || $1 || '%'
        OR regexp_replace(coalesce(phone,''), '\\D', '', 'g') LIKE '%' || regexp_replace($1, '\\D', '', 'g') || '%' AND length(regexp_replace($1, '\\D', '', 'g')) >= 4)
      ORDER BY first_name, last_name LIMIT 10`, [term]));
}
