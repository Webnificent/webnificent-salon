import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Input } from "@/components/ui";
import { forgotAction } from "../actions";

export const metadata = { title: "Reset password" };

export default function ForgotPage() {
  return (
    <div className="card p-6">
      <h1 className="text-xl font-bold">Reset your password</h1>
      <p className="mt-1 text-sm text-muted">We'll email you a link to choose a new password.</p>
      <ActionForm action={forgotAction} className="mt-4 space-y-4">
        <Input label="Email" name="email" type="email" required />
        <Submit className="btn-primary w-full" pendingText="Sending…">Send reset link</Submit>
      </ActionForm>
      <p className="mt-4 text-sm"><Link href="/login" className="link">Back to sign in</Link></p>
    </div>
  );
}
