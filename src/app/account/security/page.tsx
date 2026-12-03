import Link from "next/link";
import { cookies } from "next/headers";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Card, Logo } from "@/components/ui";
import { requireUser } from "@/core/auth/session";
import { mfaQr, openSecret } from "@/core/auth/mfa";
import { changePasswordAction, confirmMfaAction, disableMfaAction, startMfaAction } from "./actions";

export const metadata = { title: "Account security" };

export default async function Security({ searchParams }: { searchParams: Promise<{ require?: string }> }) {
  const sp = await searchParams;
  const u = await requireUser("/account/security");
  const pending = (await cookies()).get("wn_mfa_setup")?.value;
  let qr: string | null = null, secret: string | null = null;
  if (pending && !u.mfaEnabled) { try { secret = openSecret(pending); qr = await mfaQr(u.email, secret); } catch { /* expired */ } }
  return (
    <div className="mx-auto max-w-xl space-y-4 px-4 py-8">
      <div className="flex items-center justify-between"><Logo href="/app" /><Link href={u.isSuperAdmin ? "/admin" : "/app"} className="link text-sm">Back</Link></div>
      <h1 className="text-2xl font-bold">Account security</h1>
      {sp.require === "mfa" && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Platform administrators must turn on two-step verification.</p>}
      <Card title="Two-step verification (MFA)">
        {u.mfaEnabled ? (
          <ActionForm action={disableMfaAction} className="space-y-2">
            <p className="text-sm text-emerald-700">On. You'll be asked for a code from your authenticator app when you sign in.</p>
            <details><summary className="cursor-pointer text-sm text-muted">Turn off</summary>
              <div className="mt-2 space-y-2"><input name="password" type="password" className="input" placeholder="Password" /><input name="code" className="input" placeholder="Current 6-digit code" inputMode="numeric" /><Submit className="btn-danger btn-sm">Turn off</Submit></div>
            </details>
          </ActionForm>
        ) : qr ? (
          <ActionForm action={confirmMfaAction} className="space-y-3">
            <p className="text-sm">Scan with Google Authenticator, Microsoft Authenticator, 1Password or similar, then enter the code.</p>
            <img src={qr} alt="QR code for authenticator app" className="h-48 w-48" />
            <p className="break-all font-mono text-xs text-muted">Or enter: {secret}</p>
            <input name="code" className="input max-w-40" placeholder="123456" inputMode="numeric" autoComplete="one-time-code" required />
            <Submit>Confirm</Submit>
          </ActionForm>
        ) : (
          <ActionForm action={startMfaAction}><p className="mb-3 text-sm">Protect your account with a code from your phone as well as your password.</p><Submit>Set up</Submit></ActionForm>
        )}
      </Card>
      <Card title="Change password">
        <ActionForm action={changePasswordAction} resetOnSuccess className="space-y-2">
          <input name="current" type="password" className="input" placeholder="Current password" autoComplete="current-password" required />
          <input name="password" type="password" className="input" placeholder="New password (10+ characters)" autoComplete="new-password" minLength={10} required />
          <input name="confirm" type="password" className="input" placeholder="Confirm new password" autoComplete="new-password" required />
          <Submit>Change password</Submit>
        </ActionForm>
      </Card>
    </div>
  );
}
