import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { minutesLabel, money } from "@/salon/time";
import { deleteCategoryAction, saveCategoryAction } from "./actions";

export const metadata = { title: "Services" };

export default async function Services() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "services.manage");
  const { services, categories } = await ctx.db(async (db) => ({
    services: await db.query<{ id: string; name: string; category_id: string | null; duration: number; processing_min: number; price_pence: number; price_from: boolean; deposit_type: string; online_bookable: boolean; active: boolean; staff_count: number }>(
      `SELECT s.id, s.name, s.category_id, s.active_min + s.processing_min + s.finish_min AS duration, s.processing_min, s.price_pence, s.price_from, s.deposit_type,
              s.online_bookable, s.active, (SELECT count(*) FROM staff_services ss WHERE ss.service_id = s.id)::int AS staff_count
         FROM services s ORDER BY s.active DESC, s.sort, s.name`),
    categories: await db.query<{ id: string; name: string; sort: number }>(`SELECT id, name, sort FROM service_categories ORDER BY sort, name`),
  }));
  const groups = [...categories.map((c) => ({ ...c, items: services.filter((s) => s.category_id === c.id) })), { id: "", name: "Uncategorised", sort: 999, items: services.filter((s) => !s.category_id) }].filter((g) => g.id || g.items.length);
  return (
    <div>
      <PageHeader title="Services" subtitle="Your menu, prices, timings and who does what." actions={<Link href="/app/services/new" className="btn-primary">+ Add service</Link>} />
      {services.length === 0 && <Empty title="No services yet" action={<Link href="/app/services/new" className="btn-primary">Add your first service</Link>}>Add what you offer, with prices and durations, so clients can book.</Empty>}
      <div className="space-y-4">
        {groups.map((g) => (
          <Card key={g.id || "none"} title={g.name} actions={g.id ? (
            <details className="relative"><summary className="cursor-pointer text-xs text-muted">Edit</summary>
              <div className="absolute right-0 z-10 mt-1 w-64 rounded-lg border border-line bg-white p-3 shadow-lg">
                <ActionForm action={saveCategoryAction} className="space-y-2">
                  <input type="hidden" name="id" value={g.id} />
                  <input name="name" className="input" defaultValue={g.name} />
                  <input name="sort" type="number" className="input" defaultValue={g.sort} aria-label="Order" />
                  <Submit className="btn-secondary btn-sm">Save</Submit>
                </ActionForm>
                <ActionForm action={deleteCategoryAction} confirm="Delete this category?" className="mt-2"><input type="hidden" name="id" value={g.id} /><Submit className="btn-ghost btn-sm text-red-700">Delete category</Submit></ActionForm>
              </div>
            </details>) : undefined}>
            {g.items.length === 0 ? <p className="text-sm text-muted">No services in this category.</p> : (
              <ul className="divide-y divide-line">
                {g.items.map((s) => (
                  <li key={s.id}><Link href={`/app/services/${s.id}`} className={`flex flex-wrap items-center gap-3 py-2.5 text-sm hover:bg-canvas ${s.active ? "" : "opacity-50"}`}>
                    <span className="flex-1 font-medium">{s.name}</span>
                    {s.processing_min > 0 && <Badge tone="violet">processing</Badge>}
                    {s.deposit_type !== "none" && <Badge tone="amber">deposit</Badge>}
                    {!s.online_bookable && <Badge>salon only</Badge>}
                    {s.staff_count === 0 && <Badge tone="red">no staff assigned</Badge>}
                    <span className="w-16 text-muted">{minutesLabel(s.duration)}</span>
                    <span className="w-20 text-right">{s.price_from ? "from " : ""}{money(s.price_pence)}</span>
                  </Link></li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>
      <Card title="Add a category" className="mt-4">
        <ActionForm action={saveCategoryAction} resetOnSuccess className="flex gap-2"><input name="name" className="input max-w-xs" placeholder="e.g. Treatments" /><Submit className="btn-secondary">Add</Submit></ActionForm>
      </Card>
    </div>
  );
}
