import { type Db, system, withTenant } from "@/core/db";
import { UserError } from "@/core/errors";

/**
 * Verified reviews. Clients review through their own booking link once the appointment is marked
 * completed, one review per appointment, within 90 days. Salons can reply publicly and can hide a
 * review from their page (e.g. abusive language), but a hidden review still counts in the rating so
 * scores stay honest.
 */
export const REVIEW_WINDOW_DAYS = 90;

export function publicName(first: string | null, last: string | null) {
  const f = (first ?? "").trim() || "Client";
  const l = (last ?? "").trim();
  return l ? `${f} ${l[0].toUpperCase()}.` : f;
}

export async function reviewForAppointment(db: Db, appointmentId: string) {
  return db.maybe<{ id: string; rating: number; comment: string | null; reply: string | null; created_at: Date }>(
    `SELECT id, rating, comment, reply, created_at FROM reviews WHERE appointment_id = $1`, [appointmentId]);
}

export function canReview(a: { status: string; ends_at: Date }) {
  return a.status === "completed" && Date.now() - a.ends_at.getTime() < REVIEW_WINDOW_DAYS * 86400_000;
}

export async function submitReview(salonId: string, appointmentId: string, input: { rating: number; comment: string }) {
  const rating = Math.round(Number(input.rating));
  if (!(rating >= 1 && rating <= 5)) throw new UserError("Choose from 1 to 5 stars.");
  const comment = input.comment.trim().slice(0, 1500) || null;
  return withTenant(salonId, null, async (db) => {
    const a = await db.one<{ status: string; ends_at: Date; customer_id: string | null; first_name: string | null; last_name: string | null; staff_id: string | null }>(
      `SELECT a.status, a.ends_at, a.customer_id, c.first_name, c.last_name,
              (SELECT staff_id FROM appointment_items i WHERE i.appointment_id = a.id ORDER BY sort LIMIT 1) AS staff_id
         FROM appointments a LEFT JOIN customers c ON c.id = a.customer_id WHERE a.id = $1`, [appointmentId]);
    if (!canReview(a)) throw new UserError("You can leave a review once your appointment is complete.");
    const r = await db.maybe<{ id: string }>(
      `INSERT INTO reviews (salon_id, appointment_id, customer_id, staff_id, rating, comment, author_name)
       VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6) ON CONFLICT (appointment_id) DO NOTHING RETURNING id`,
      [appointmentId, a.customer_id, a.staff_id, rating, comment, publicName(a.first_name, a.last_name)]);
    if (!r) throw new UserError("You've already reviewed this visit. Thank you!");
    return r.id;
  });
}

export async function replyToReview(db: Db, reviewId: string, reply: string) {
  const text = reply.trim().slice(0, 1000);
  await db.query(`UPDATE reviews SET reply = NULLIF($2, ''), replied_at = CASE WHEN $2 = '' THEN NULL ELSE now() END WHERE id = $1`, [reviewId, text]);
}

export async function setReviewHidden(db: Db, reviewId: string, hidden: boolean) {
  await db.query(`UPDATE reviews SET hidden = $2 WHERE id = $1`, [reviewId, hidden]);
}

/** Rating summary and latest visible reviews for a salon's public page. */
export async function publicReviews(salonId: string, limit = 6) {
  const summary = await system.one<{ rating: number | null; n: number; dist: number[] }>(
    `SELECT round(avg(rating)::numeric, 1)::float AS rating, count(*)::int AS n,
            ARRAY[count(*) FILTER (WHERE rating=5), count(*) FILTER (WHERE rating=4), count(*) FILTER (WHERE rating=3),
                  count(*) FILTER (WHERE rating=2), count(*) FILTER (WHERE rating=1)]::int[] AS dist
       FROM reviews WHERE salon_id = $1`, [salonId]);
  const latest = await system.query<{ id: string; rating: number; comment: string | null; author_name: string; reply: string | null; created_at: Date; staff: string | null }>(
    `SELECT r.id, r.rating, r.comment, r.author_name, r.reply, r.created_at, st.display_name AS staff
       FROM reviews r LEFT JOIN staff st ON st.id = r.staff_id
      WHERE r.salon_id = $1 AND NOT r.hidden ORDER BY (r.comment IS NOT NULL) DESC, r.created_at DESC LIMIT $2`, [salonId, limit]);
  return { ...summary, latest };
}
