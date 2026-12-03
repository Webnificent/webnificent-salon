import { ActionForm, Submit } from "@/components/ActionForm";
import { Input } from "@/components/ui";
import { resetAction } from "../../actions";

export const metadata = { title: "Choose a new password" };

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="card p-6">
      <h1 className="text-xl font-bold">Choose a new password</h1>
      <ActionForm action={resetAction} className="mt-4 space-y-4">
        <input type="hidden" name="token" value={token} />
        <Input label="New password" name="password" type="password" autoComplete="new-password" minLength={10} required hint="At least 10 characters, with letters and numbers or symbols." />
        <Input label="Confirm password" name="confirm" type="password" autoComplete="new-password" required />
        <Submit className="btn-primary w-full">Update password</Submit>
      </ActionForm>
    </div>
  );
}
