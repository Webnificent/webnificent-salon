import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, Empty, PageHeader, Stat } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { fmtDateTime, money } from "@/salon/time";
import { REASON_LABEL, type Product } from "@/salon/stock";
import { adjustStockAction, archiveProductAction, saveProductAction } from "./actions";

export const metadata = { title: "Stock" };

function ProductFields({ p }: { p?: Product }) {
  return (
    <div className="grid gap-3 sm:grid-cols-6">
      <div className="sm:col-span-2"><label className="label">Product name</label><input name="name" className="input" defaultValue={p?.name} required placeholder="e.g. Repair shampoo 250ml" /></div>
      <div><label className="label">Brand</label><input name="brand" className="input" defaultValue={p?.brand ?? ""} /></div>
      <div><label className="label">Type</label>
        <select name="kind" className="input" defaultValue={p?.kind ?? "retail"}><option value="retail">Retail (sold)</option><option value="professional">Salon use</option></select></div>
      <div><label className="label">Cost (£)</label><input name="cost" className="input" inputMode="decimal" defaultValue={p ? (p.cost_pence / 100).toFixed(2) : ""} placeholder="0.00" /></div>
      <div><label className="label">Price (£)</label><input name="price" className="input" inputMode="decimal" defaultValue={p ? (p.price_pence / 100).toFixed(2) : ""} placeholder="0.00" /></div>
      <div className="sm:col-span-2"><label className="label">Barcode (optional)</label><input name="barcode" className="input" defaultValue={p?.barcode ?? ""} /></div>
      <div><label className="label">Reorder at</label><input name="reorder_level" type="number" min={0} className="input" defaultValue={p?.reorder_level ?? 2} /></div>
      {!p && <div><label className="label">In stock now</label><input name="opening" type="number" min={0} className="input" defaultValue={0} /></div>}
    </div>
  );
}

export default async function Stock({ searchParams }: { searchParams: Promise<{ show?: string; q?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  assertCan(ctx.role, "payments.take");
  if (!ctx.features.has("stock")) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Stock" />
        <Empty title="Stock control is on Professional and above" action={ctx.can("billing.manage") ? <Link href="/app/billing" className="btn-primary">See plans</Link> : undefined}>
          Track retail and salon products, sell products at checkout, get low-stock alerts and see what your stock is worth.
        </Empty>
      </div>
    );
  }
  const manage = ctx.can("services.manage");
  const showArchived = sp.show === "archived";
  const q = (sp.q ?? "").trim();
  const { products, totals, recent } = await ctx.db(async (db) => ({
    products: await db.query<Product & { sold_30: number }>(
      `SELECT p.*, COALESCE((SELECT -SUM(change) FROM stock_movements m WHERE m.product_id = p.id AND m.reason = 'sold' AND m.created_at > now() - interval '30 days'), 0)::int AS sold_30
         FROM products p WHERE p.active = $1 AND ($2 = '' OR p.name ILIKE '%' || $2 || '%' OR p.brand ILIKE '%' || $2 || '%' OR p.barcode = $2)
        ORDER BY (p.stock_qty <= p.reorder_level) DESC, p.name`, [!showArchived, q]),
    totals: await db.one<{ cost: number; retail: number; low: number; sales_30: number }>(
      `SELECT COALESCE(SUM(GREATEST(stock_qty,0) * cost_pence), 0)::int AS cost,
              COALESCE(SUM(GREATEST(stock_qty,0) * price_pence) FILTER (WHERE kind = 'retail'), 0)::int AS retail,
              count(*) FILTER (WHERE stock_qty <= reorder_level)::int AS low,
              COALESCE((SELECT SUM(-change * unit_price_pence) FROM stock_movements WHERE reason = 'sold' AND created_at > now() - interval '30 days'), 0)::int AS sales_30
         FROM products WHERE active`),
    recent: await db.query<{ id: string; name: string; change: number; reason: string; note: string | null; created_at: Date; by: string | null; appointment_id: string | null }>(
      `SELECT m.id, p.name, m.change, m.reason, m.note, m.created_at, u.name AS by, m.appointment_id
         FROM stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.created_by
        ORDER BY m.created_at DESC LIMIT 15`),
  }));
  const tz = ctx.salon.timezone;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Stock" subtitle="Retail and salon products, deliveries, sales and stock counts." />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Low on stock" value={totals.low} sub={totals.low ? "at or below reorder level" : "all good"} />
        <Stat label="Retail sales" value={money(totals.sales_30)} sub="last 30 days" />
        <Stat label="Stock value (cost)" value={money(totals.cost)} />
        <Stat label="Retail value" value={money(totals.retail)} />
      </div>

      {manage && (
        <details className="card p-4" open={products.length === 0 && !showArchived && !q}>
          <summary className="cursor-pointer text-sm font-semibold">+ Add a product</summary>
          <ActionForm action={saveProductAction} resetOnSuccess className="mt-3 space-y-3">
            <ProductFields />
            <Submit>Add product</Submit>
          </ActionForm>
        </details>
      )}

      <Card title={showArchived ? "Archived products" : "Products"} actions={
        <div className="flex items-center gap-2">
          <form className="flex gap-1"><input name="q" defaultValue={q} placeholder="Search or scan barcode" className="input py-1 text-sm" aria-label="Search products" />{showArchived && <input type="hidden" name="show" value="archived" />}</form>
          <Link href={showArchived ? "/app/stock" : "/app/stock?show=archived"} className="btn-ghost btn-sm">{showArchived ? "Active" : "Archived"}</Link>
        </div>
      }>
        {products.length === 0 ? <p className="text-sm text-muted">{q ? "No products match." : showArchived ? "Nothing archived." : "No products yet. Add your first one above."}</p> : (
          <div className="divide-y divide-line">
            {products.map((p) => {
              const low = p.stock_qty <= p.reorder_level;
              return (
                <details key={p.id} className="group py-2">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="min-w-0 flex-1"><span className="font-medium">{p.name}</span>{p.brand && <span className="text-muted"> · {p.brand}</span>}</span>
                    <Badge tone={p.kind === "retail" ? "brand" : "gray"}>{p.kind === "retail" ? "Retail" : "Salon use"}</Badge>
                    {p.kind === "retail" && <span className="w-20 text-right">{money(p.price_pence)}</span>}
                    <span className="w-24 text-right text-xs text-muted">{p.sold_30 ? `${p.sold_30} sold / 30d` : ""}</span>
                    <span className={`w-20 text-right font-semibold ${low ? "text-red-700" : ""}`}>{p.stock_qty} in stock</span>
                    {low && <Badge tone="red">Reorder</Badge>}
                  </summary>
                  <div className="mt-3 space-y-3 rounded-lg bg-canvas p-3">
                    <ActionForm action={adjustStockAction} resetOnSuccess className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <div><label className="label">What happened?</label>
                        <select name="mode" className="input w-auto">
                          <option value="received">Delivery received (+)</option>
                          <option value="used">Used in the salon (−)</option>
                          <option value="damaged">Damaged / written off (−)</option>
                          {manage && <option value="count">Stock count (set to)</option>}
                        </select></div>
                      <div><label className="label">Quantity</label><input name="qty" type="number" min={0} className="input w-24" required /></div>
                      <div className="flex-1"><label className="label">Note</label><input name="note" className="input" placeholder="Optional, e.g. supplier invoice no." /></div>
                      <Submit className="btn-secondary">Update stock</Submit>
                    </ActionForm>
                    {manage && (
                      <details>
                        <summary className="cursor-pointer text-xs font-medium text-muted">Edit product</summary>
                        <ActionForm action={saveProductAction} className="mt-2 space-y-3">
                          <input type="hidden" name="id" value={p.id} />
                          <ProductFields p={p} />
                          <div className="flex gap-2"><Submit className="btn-secondary">Save</Submit></div>
                        </ActionForm>
                        <ActionForm action={archiveProductAction} className="mt-2">
                          <input type="hidden" name="id" value={p.id} /><input type="hidden" name="active" value={p.active ? "false" : "true"} />
                          <Submit className="btn-ghost btn-sm">{p.active ? "Archive product" : "Restore product"}</Submit>
                        </ActionForm>
                      </details>
                    )}
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </Card>

      <Card title="Recent stock changes">
        {recent.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <div className="overflow-x-auto"><table className="dtable">
            <thead><tr><th>When</th><th>Product</th><th>What</th><th className="text-right">Change</th><th>By</th></tr></thead>
            <tbody>{recent.map((m) => (
              <tr key={m.id}>
                <td className="whitespace-nowrap">{fmtDateTime(m.created_at, tz)}</td>
                <td>{m.name}</td>
                <td>{REASON_LABEL[m.reason]}{m.appointment_id && <> · <Link href={`/app/appointments/${m.appointment_id}`} className="link">appointment</Link></>}{m.note && <span className="block text-xs text-muted">{m.note}</span>}</td>
                <td className={`text-right font-medium ${m.change > 0 ? "text-emerald-700" : ""}`}>{m.change > 0 ? `+${m.change}` : m.change}</td>
                <td className="text-muted">{m.by ?? "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
