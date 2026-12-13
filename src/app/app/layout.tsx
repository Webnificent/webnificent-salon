import Link from "next/link";
import { AppNav, type NavItem } from "@/components/AppNav";
import { Logo } from "@/components/ui";
import { myMemberships, requireSalon } from "@/salon/context";
import { ROLE_LABELS } from "@/core/rbac";
import { switchSalonAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireSalon();
  const memberships = await myMemberships(ctx.user.userId);
  const items: NavItem[] = [
    { href: "/app", label: "Dashboard", icon: "home" },
    { href: "/app/diary", label: "Diary", icon: "calendar" },
  ];
  if (ctx.can("customers.view")) items.push({ href: "/app/customers", label: "Clients", icon: "users" });
  if (ctx.can("payments.take")) items.push({ href: "/app/sales", label: "Sales", icon: "card" });
  if (ctx.can("services.manage")) items.push({ href: "/app/services", label: "Services", icon: "scissors" });
  if (ctx.can("staff.view")) items.push({ href: "/app/staff", label: "Team", icon: "team" });
  if (ctx.can("payments.take") && (ctx.features.has("stock") || ctx.can("billing.manage"))) items.push({ href: "/app/stock", label: "Stock", icon: "box", locked: !ctx.features.has("stock") });
  if (ctx.features.has("waitlist") && ctx.can("diary.manage_all")) items.push({ href: "/app/waitlist", label: "Waitlist", icon: "clock" });
  if (ctx.can("reports.view")) items.push({ href: "/app/reports", label: "Reports", icon: "chart" });
  if (ctx.can("settings.manage")) items.push({ href: "/app/marketing", label: "Marketing", icon: "megaphone", locked: !ctx.features.has("marketing") });
  if (ctx.can("settings.manage")) items.push({ href: "/app/reviews", label: "Reviews", icon: "star" });
  if (ctx.can("settings.manage")) {
    items.push({ href: "/app/messages", label: "Messages", icon: "mail" });
    items.push({ href: "/app/booking-site", label: "Booking site", icon: "globe" });
    items.push({ href: "/app/settings", label: "Settings", icon: "cog" });
  }
  if (ctx.can("billing.manage")) items.push({ href: "/app/billing", label: "Plan & billing", icon: "bill" });

  const trialDays = ctx.salon.subscription_status === "trialing" && ctx.salon.trial_ends_at
    ? Math.ceil((ctx.salon.trial_ends_at.getTime() - Date.now()) / 86400000) : null;

  const sidebar = (
    <div className="flex h-full flex-col gap-4 p-4">
      <Logo href="/app" />
      {memberships.length > 1 ? (
        <form action={switchSalonAction}>
          <select name="salonId" defaultValue={ctx.salon.id} className="input" aria-label="Switch salon">
            {memberships.map((m) => <option key={m.salon_id} value={m.salon_id}>{m.name}</option>)}
          </select>
          <button className="btn-ghost btn-sm mt-1 w-full">Switch</button>
        </form>
      ) : (
        <div className="rounded-lg bg-canvas px-3 py-2">
          <p className="truncate text-sm font-semibold">{ctx.salon.name}</p>
          <p className="text-xs text-muted">{ROLE_LABELS[ctx.role]}</p>
        </div>
      )}
      <AppNav items={items} />
      <div className="mt-auto space-y-1 border-t border-line pt-3 text-sm">
        <Link href={`/${ctx.salon.slug}`} target="_blank" className="block rounded-lg px-3 py-1.5 text-muted hover:bg-black/5">View booking page ↗</Link>
        <Link href="/account/security" className="block rounded-lg px-3 py-1.5 text-muted hover:bg-black/5">{ctx.user.name} · Security</Link>
        {ctx.user.isSuperAdmin && <Link href="/admin" className="block rounded-lg px-3 py-1.5 text-muted hover:bg-black/5">Webnificent admin</Link>}
        <form action="/logout" method="post"><button className="w-full rounded-lg px-3 py-1.5 text-left text-muted hover:bg-black/5">Sign out</button></form>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-64 shrink-0 border-r border-line bg-white lg:block lg:h-screen lg:sticky lg:top-0 lg:overflow-y-auto">{sidebar}</aside>
      <details className="group border-b border-line bg-white lg:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
          <Logo href="/app" />
          <span className="text-sm font-medium text-muted">Menu</span>
        </summary>
        <div className="border-t border-line">{sidebar}</div>
      </details>
      <main className="min-w-0 flex-1">
        {!ctx.usable && (
          <div className="bg-red-600 px-4 py-2 text-center text-sm text-white">
            Your subscription is inactive, so changes are paused. <Link href="/app/billing" className="font-semibold underline">Update billing</Link>
          </div>
        )}
        {ctx.user.readOnly ? (
          <div className="bg-brand px-4 py-2 text-center text-sm text-white">
            You're viewing a demo salon. Look around freely; changes aren't saved. <Link href="/signup" className="font-semibold underline">Start your own free trial</Link>
          </div>
        ) : ctx.usable && trialDays != null && trialDays <= 14 && (
          <div className="bg-accent-soft px-4 py-2 text-center text-sm text-ink">
            {trialDays > 0 ? `${trialDays} day${trialDays === 1 ? "" : "s"} left in your free trial.` : "Your trial ends today."}{" "}
            {ctx.can("billing.manage") && <Link href="/app/billing" className="font-semibold text-accent underline">Choose a plan</Link>}
          </div>
        )}
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</div>
      </main>
    </div>
  );
}
