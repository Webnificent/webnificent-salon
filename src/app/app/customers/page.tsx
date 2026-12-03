import Link from "next/link";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { money } from "@/salon/time";
import { DateTime } from "luxon";

export const metadata = { title: "Clients" };
const PAGE = 50;

export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string; tag?: string; page?: string; erased?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  assertCan(ctx.role, "customers.view");
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? "").trim();
  const { rows, total, tags } = await ctx.db(async (db) => {
    const where = `anonymised_at IS NULL AND ($1 = '' OR lower(first_name || ' ' || last_name) LIKE '%' || lower($1) || '%' OR email ILIKE '%' || $1 || '%' OR phone LIKE '%' || $1 || '%')
                   AND ($2 = '' OR $2 = ANY(tags))`;
    const rows = await db.query<{ id: string; first_name: string; last_name: string; email: string | null; phone: string | null; tags: string[]; visits: number; spend: number; last_visit: Date | null; created_at: Date }>(
      `SELECT c.id, c.first_name, c.last_name, c.email, c.phone, c.tags, c.created_at,
              (SELECT count(*) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'completed')::int AS visits,
              (SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount_pence ELSE amount_pence END),0) FROM payments p WHERE p.customer_id = c.id AND p.status='succeeded')::int AS spend,
              (SELECT max(starts_at) FROM appointments a WHERE a.customer_id = c.id AND a.status = 'completed') AS last_visit
         FROM customers c WHERE ${where} ORDER BY c.first_name, c.last_name LIMIT ${PAGE} OFFSET $3`, [q, sp.tag ?? "", (page - 1) * PAGE]);
    const total = (await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM customers WHERE ${where}`, [q, sp.tag ?? ""])).n;
    const tags = await db.query<{ tag: string; n: number }>(`SELECT unnest(tags) AS tag, count(*)::int AS n FROM customers WHERE anonymised_at IS NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 15`);
    return { rows, total, tags };
  });
  const pages = Math.ceil(total / PAGE);
  return (
    <div>
      <PageHeader title="Clients" subtitle={`${total} client${total === 1 ? "" : "s"}`}
        actions={<>
          {ctx.can("customers.export") && <a href="/app/export/customers" className="btn-secondary">Export CSV</a>}
          {ctx.can("customers.manage") && <Link href="/app/customers/new" className="btn-primary">+ Add client</Link>}
        </>} />
      {sp.erased && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Client's personal data has been erased. Anonymous sales records were kept for your accounts.</p>}
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Search name, email or phone" className="input max-w-sm" />
        {sp.tag && <input type="hidden" name="tag" value={sp.tag} />}
        <button className="btn-secondary">Search</button>
      </form>
      {tags.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
          <Link href="/app/customers" className={`rounded-full border px-2.5 py-1 ${!sp.tag ? "border-brand bg-brand-soft" : "border-line bg-white"}`}>All</Link>
          {tags.map((t) => <Link key={t.tag} href={`/app/customers?tag=${encodeURIComponent(t.tag)}`} className={`rounded-full border px-2.5 py-1 ${sp.tag === t.tag ? "border-brand bg-brand-soft" : "border-line bg-white"}`}>{t.tag} · {t.n}</Link>)}
        </div>
      )}
      {rows.length === 0 ? <Empty title={q ? "No clients match" : "No clients yet"}>Clients are added automatically when they book online, or you can add them here.</Empty> : (
        <div className="card overflow-x-auto">
          <table className="dtable">
            <thead><tr><th>Name</th><th>Contact</th><th>Visits</th><th>Spend</th><th>Last visit</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-canvas">
                  <td><Link href={`/app/customers/${c.id}`} className="link">{c.first_name} {c.last_name}</Link>
                    <div className="mt-0.5 flex flex-wrap gap-1">{c.tags.slice(0, 4).map((t) => <Badge key={t}>{t}</Badge>)}</div></td>
                  <td className="text-muted">{c.email}<div>{c.phone}</div></td>
                  <td>{c.visits}</td>
                  <td>{money(c.spend)}</td>
                  <td className="text-muted">{c.last_visit ? DateTime.fromJSDate(c.last_visit).toFormat("d LLL yyyy") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center gap-2 text-sm">
          {page > 1 && <Link className="btn-secondary btn-sm" href={`/app/customers?q=${encodeURIComponent(q)}&tag=${sp.tag ?? ""}&page=${page - 1}`}>Previous</Link>}
          <span className="text-muted">Page {page} of {pages}</span>
          {page < pages && <Link className="btn-secondary btn-sm" href={`/app/customers?q=${encodeURIComponent(q)}&tag=${sp.tag ?? ""}&page=${page + 1}`}>Next</Link>}
        </div>
      )}
    </div>
  );
}
