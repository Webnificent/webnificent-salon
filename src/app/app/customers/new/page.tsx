import { ActionForm, Submit } from "@/components/ActionForm";
import { CustomerFields } from "@/components/CustomerFields";
import { PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { createCustomerAction } from "../actions";

export const metadata = { title: "Add client" };

export default async function NewCustomer() {
  const ctx = await requireSalon();
  const staff = await ctx.db((db) => db.query<{ id: string; display_name: string }>(`SELECT id, display_name FROM staff WHERE active ORDER BY sort`));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Add client" />
      <ActionForm action={createCustomerAction} className="card space-y-4 p-5">
        <CustomerFields staff={staff} />
        <Submit>Add client</Submit>
      </ActionForm>
    </div>
  );
}
