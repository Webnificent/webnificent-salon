import { ActionForm, Submit } from "@/components/ActionForm";
import { Input } from "@/components/ui";
import { mfaAction } from "../../actions";

export const metadata = { title: "Two-step verification" };

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="card p-6">
      <h1 className="text-xl font-bold">Two-step verification</h1>
      <p className="mt-1 text-sm text-muted">Enter the 6-digit code from your authenticator app.</p>
      <ActionForm action={mfaAction} className="mt-4 space-y-4">
        <input type="hidden" name="next" value={sp.next ?? ""} />
        <Input label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus />
        <Submit className="btn-primary w-full" pendingText="Checking…">Verify</Submit>
      </ActionForm>
    </div>
  );
}
