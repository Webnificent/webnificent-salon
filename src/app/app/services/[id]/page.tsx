import { notFound } from "next/navigation";
import { ServiceForm, type ServiceValues } from "@/components/ServiceForm";
import { PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { assertCan } from "@/core/rbac";
import { saveServiceAction } from "../actions";

export const metadata = { title: "Service" };

export default async function ServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireSalon();
  assertCan(ctx.role, "services.manage");
  const isNew = id === "new";
  if (!isNew && !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await ctx.db(async (db) => ({
    s: isNew ? {} : await db.maybe<ServiceValues>(`SELECT s.*, ARRAY(SELECT staff_id FROM staff_services WHERE service_id = s.id) AS staff_ids FROM services s WHERE id = $1`, [id]),
    categories: await db.query<{ id: string; name: string }>(`SELECT id, name FROM service_categories ORDER BY sort, name`),
    staff: await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE active ORDER BY sort, display_name`),
  }));
  if (!data.s) notFound();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={isNew ? "Add service" : data.s.name ?? "Service"} />
      <ServiceForm action={saveServiceAction} s={data.s} categories={data.categories} staff={data.staff} />
    </div>
  );
}
