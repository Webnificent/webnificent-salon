import { ActionForm, Submit } from "@/components/ActionForm";
import { SalonNameAndSlug } from "@/components/SlugField";
import { requireUser } from "@/core/auth/session";
import { addSalonAction } from "../../actions";

export const metadata = { title: "Add a salon" };

export default async function AddSalonPage() {
  const user = await requireUser();
  const host = new URL(process.env.APP_URL ?? "http://localhost:3000").host;
  return (
    <div className="card p-6">
      <h1 className="text-xl font-bold">Set up your salon</h1>
      <p className="mt-1 text-sm text-muted">Signed in as {user.email}.</p>
      <ActionForm action={addSalonAction} className="mt-4 space-y-4">
        <SalonNameAndSlug host={host} />
        <input type="hidden" name="plan" value="starter" />
        <Submit className="btn-primary w-full">Create salon</Submit>
      </ActionForm>
    </div>
  );
}
