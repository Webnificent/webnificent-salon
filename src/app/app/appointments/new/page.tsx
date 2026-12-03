import { DateTime } from "luxon";
import { NewAppointmentForm } from "@/components/NewAppointmentForm";
import { PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { createAppointmentAction } from "../actions";
import { searchCustomersAction } from "../../customers-search";

export const metadata = { title: "New appointment" };

export default async function NewAppointment({ searchParams }: { searchParams: Promise<{ date?: string; time?: string; staff?: string; customer?: string }> }) {
  const sp = await searchParams;
  const ctx = await requireSalon();
  const { services, staff, customer } = await ctx.db(async (db) => ({
    services: await db.query<{ id: string; name: string; category: string | null; duration: number; price_pence: number; staff_ids: string[] }>(
      `SELECT s.id, s.name, c.name AS category, s.active_min + s.processing_min + s.finish_min AS duration, s.price_pence,
              ARRAY(SELECT staff_id FROM staff_services WHERE service_id = s.id) AS staff_ids
         FROM services s LEFT JOIN service_categories c ON c.id = s.category_id WHERE s.active ORDER BY c.sort NULLS LAST, s.sort, s.name`),
    staff: await db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE active ORDER BY sort, display_name`),
    customer: sp.customer ? await db.maybe<{ id: string; name: string; email: string | null; phone: string | null }>(
      `SELECT id, trim(first_name || ' ' || last_name) AS name, email, phone FROM customers WHERE id = $1`, [sp.customer]) : null,
  }));
  const now = DateTime.now().setZone(ctx.salon.timezone);
  const roundedNow = now.plus({ minutes: 15 - (now.minute % 15) }).toFormat("HH:mm");
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="New appointment" />
      <NewAppointmentForm
        action={createAppointmentAction}
        search={searchCustomersAction}
        services={services}
        staff={staff}
        lockStaffId={ctx.can("diary.manage_all") ? null : ctx.staffId}
        defaults={{ date: sp.date ?? now.toISODate()!, time: sp.time ?? roundedNow, staffId: sp.staff ?? ctx.staffId, customer }}
      />
    </div>
  );
}
