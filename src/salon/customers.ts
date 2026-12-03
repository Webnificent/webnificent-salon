import type { Db } from "@/core/db";
import { NotFoundError } from "@/core/errors";

/** Full GDPR subject-access export of one customer, from this salon only. */
export async function exportCustomer(db: Db, customerId: string) {
  const customer = await db.maybe(`SELECT * FROM customers WHERE id = $1`, [customerId]);
  if (!customer) throw new NotFoundError("Customer");
  const appointments = await db.query(
    `SELECT a.ref, a.status, a.source, a.starts_at, a.ends_at, a.total_pence, a.discount_pence, a.customer_notes, a.cancel_reason,
            ARRAY(SELECT service_name FROM appointment_items WHERE appointment_id = a.id ORDER BY sort) AS services
       FROM appointments a WHERE customer_id = $1 ORDER BY starts_at`, [customerId],
  );
  const payments = await db.query(`SELECT kind, method, amount_pence, status, created_at FROM payments WHERE customer_id = $1 ORDER BY created_at`, [customerId]);
  const messages = await db.query(`SELECT key, channel, to_address, subject, status, sent_at FROM notifications WHERE customer_id = $1 ORDER BY created_at`, [customerId]);
  return { exported_at: new Date().toISOString(), customer, appointments, payments, messages };
}

/**
 * Right to erasure: removes personal data but keeps anonymous financial/appointment records,
 * which businesses must retain for tax purposes.
 */
export async function anonymiseCustomer(db: Db, customerId: string) {
  const r = await db.maybe(
    `UPDATE customers SET first_name = 'Deleted', last_name = 'customer', email = NULL, phone = NULL, birthday = NULL, gender = NULL,
        notes = NULL, allergies = NULL, tags = '{}', user_id = NULL, accepts_email_marketing = false, accepts_sms_marketing = false,
        anonymised_at = now() WHERE id = $1 RETURNING id`, [customerId],
  );
  if (!r) throw new NotFoundError("Customer");
  await db.query(`UPDATE appointments SET customer_notes = NULL WHERE customer_id = $1`, [customerId]);
  await db.query(`UPDATE notifications SET to_address = 'redacted', body = 'redacted', subject = NULL WHERE customer_id = $1`, [customerId]);
  await db.query(`DELETE FROM waitlist WHERE customer_id = $1`, [customerId]);
}

export async function customerStats(db: Db, customerId: string) {
  return db.one<{ visits: number; spend: number; no_shows: number; cancellations: number; last_visit: Date | null; next_visit: Date | null }>(
    `SELECT count(*) FILTER (WHERE status = 'completed')::int AS visits,
            COALESCE((SELECT SUM(CASE WHEN kind = 'refund' THEN -amount_pence ELSE amount_pence END) FROM payments
                       WHERE customer_id = $1 AND status = 'succeeded'), 0)::int AS spend,
            count(*) FILTER (WHERE status = 'no_show')::int AS no_shows,
            count(*) FILTER (WHERE status = 'cancelled')::int AS cancellations,
            max(starts_at) FILTER (WHERE status = 'completed') AS last_visit,
            min(starts_at) FILTER (WHERE starts_at > now() AND status IN ('booked','confirmed','pending_payment')) AS next_visit
       FROM appointments WHERE customer_id = $1`, [customerId],
  );
}
