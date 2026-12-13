import { system } from "@/core/db";

/**
 * Public salon directory ("Find a salon"). Cross-tenant by nature, so it runs on the system pool and
 * returns only public listing fields of salons that opted in, take online bookings and have a
 * working subscription.
 */
export type DirectoryEntry = {
  id: string; name: string; slug: string; tagline: string | null; city: string | null; address: string | null;
  logo_url: string | null; brand_color: string; listing_about: string | null;
  from_pence: number | null; categories: string[]; rating: number | null; review_count: number;
};

const LISTED = `s.listed AND s.booking_enabled
  AND (s.subscription_status IN ('active','past_due')
       OR (s.subscription_status = 'trialing' AND (s.trial_ends_at IS NULL OR s.trial_ends_at > now()))
       OR (s.subscription_status = 'cancelled' AND s.current_period_end > now()))`;

const SELECT = `SELECT s.id, s.name, s.slug, s.tagline, s.city, s.address, s.logo_url, s.brand_color, s.listing_about,
    (SELECT min(sv.price_pence) FROM services sv WHERE sv.salon_id = s.id AND sv.active AND sv.online_bookable)::int AS from_pence,
    ARRAY(SELECT DISTINCT c.name FROM service_categories c JOIN services sv ON sv.category_id = c.id AND sv.active AND sv.online_bookable
           WHERE c.salon_id = s.id ORDER BY c.name LIMIT 6) AS categories,
    r.rating, COALESCE(r.n, 0)::int AS review_count
  FROM salons s
  LEFT JOIN LATERAL (SELECT round(avg(rating)::numeric, 1)::float AS rating, count(*) AS n FROM reviews WHERE salon_id = s.id) r ON true`;

export async function searchDirectory(opts: { q?: string; city?: string; limit?: number }) {
  const q = (opts.q ?? "").trim().slice(0, 60);
  const city = (opts.city ?? "").trim().slice(0, 60);
  const where = [LISTED];
  const params: unknown[] = [];
  if (city) {
    params.push(city.toLowerCase());
    where.push(`lower(s.city) = $${params.length}`);
  }
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    const p = `$${params.length}`;
    where.push(`(s.name ILIKE ${p} OR s.city ILIKE ${p} OR s.tagline ILIKE ${p} OR s.address ILIKE ${p}
      OR EXISTS (SELECT 1 FROM services sv WHERE sv.salon_id = s.id AND sv.active AND sv.online_bookable AND sv.name ILIKE ${p}))`);
  }
  params.push(Math.min(opts.limit ?? 60, 100));
  return system.query<DirectoryEntry>(
    `${SELECT} WHERE ${where.join(" AND ")}
      ORDER BY (COALESCE(r.n, 0) > 0) DESC, r.rating DESC NULLS LAST, COALESCE(r.n, 0) DESC, s.name
      LIMIT $${params.length}`, params);
}

/** Towns and cities that have at least one listed salon, with counts, for browsing. */
export async function directoryCities() {
  return system.query<{ city: string; n: number }>(
    `SELECT initcap(lower(s.city)) AS city, count(*)::int AS n FROM salons s WHERE ${LISTED} AND s.city IS NOT NULL
      GROUP BY lower(s.city) ORDER BY n DESC, 1 LIMIT 40`);
}

export async function listedSlugs() {
  return system.query<{ slug: string; updated_at: Date }>(`SELECT s.slug, s.updated_at FROM salons s WHERE ${LISTED}`);
}
