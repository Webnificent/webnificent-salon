import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Input } from "@/components/ui";
import { loginAction } from "../actions";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="card p-6">
      <h1 className="text-xl font-bold">Sign in</h1>
      {sp.reset && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Password updated. Please sign in.</p>}
      <ActionForm action={loginAction} className="mt-4 space-y-4">
        <input type="hidden" name="next" value={sp.next ?? ""} />
        <Input label="Email" name="email" type="email" autoComplete="email" required />
        <Input label="Password" name="password" type="password" autoComplete="current-password" required />
        <Submit className="btn-primary w-full" pendingText="Signing in…">Sign in</Submit>
      </ActionForm>
      <div className="mt-4 flex justify-between text-sm">
        <Link href="/forgot-password" className="link">Forgot password?</Link>
        <Link href="/signup" className="link">Start a free trial</Link>
        {process.env.DEMO_MODE === "1" && <a href="/demo" className="link font-semibold">View the demo salon →</a>}
      </div>
    </div>
  );
}
