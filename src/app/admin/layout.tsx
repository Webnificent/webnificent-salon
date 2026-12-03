import Link from "next/link";
import { Logo } from "@/components/ui";
import { requireSuperAdmin } from "@/core/auth/session";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const u = await requireSuperAdmin();
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-ink text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-4 py-3">
          <Logo href="/admin" light />
          <span className="rounded bg-accent px-2 py-0.5 text-xs font-bold uppercase">Super admin</span>
          <nav className="flex gap-3 text-sm text-white/80">
            <Link href="/admin" className="hover:text-white">Salons</Link>
            <Link href="/admin/plans" className="hover:text-white">Plans</Link>
            <Link href="/app" className="hover:text-white">My salon</Link>
            <Link href="/account/security" className="hover:text-white">Security</Link>
          </nav>
          <span className="ml-auto text-xs text-white/60">{u.email}</span>
          <form action="/logout" method="post"><button className="text-sm text-white/80 hover:text-white">Sign out</button></form>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
