import Link from "next/link";
import { verifyEmail } from "@/core/auth/verify";
import { UserError } from "@/core/errors";

export const metadata = { title: "Confirm email" };

export default async function VerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let error: string | null = null;
  try {
    await verifyEmail(token);
  } catch (e) {
    error = e instanceof UserError ? e.message : "Something went wrong.";
  }
  return (
    <div className="card p-6 text-center">
      <h1 className="text-xl font-bold">{error ? "Link not valid" : "Email confirmed"}</h1>
      <p className="mt-2 text-sm text-muted">{error ?? "Thanks. Your account is fully set up."}</p>
      <Link href="/app" className="btn-primary mt-4">Continue</Link>
    </div>
  );
}
