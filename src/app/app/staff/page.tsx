import Link from "next/link";
import { ActionForm, Submit } from "@/components/ActionForm";
import { Badge, Card, PageHeader } from "@/components/ui";
import { requireSalon } from "@/salon/context";
import { ROLE_LABELS, ROLES, assertCan } from "@/core/rbac";
import { WEEKDAYS } from "@/salon/staff";
import { changeRoleAction, createStaffAction, inviteAction } from "./actions";

export const metadata = { title: "Team" };

export default async function Team() {
  const ctx = await requireSalon();
  assertCan(ctx.role, "staff.view");
  const { staff, members } = await ctx.db(async (db) => ({
    staff: await db.query<{ id: string; display_name: string; title: string | null; color: string; active: boolean; bookable: boolean; employment: string; user_id: string | null; days: number[] }>(
      `SELECT s.id, s.display_name, s.title, s.color, s.active, s.bookable, s.employment, s.user_id,
              ARRAY(SELECT DISTINCT weekday FROM staff_hours h WHERE h.staff_id = s.id ORDER BY 1) AS days
         FROM staff s ORDER BY s.active DESC, s.sort, s.display_name`),
    members: ctx.can("team.manage") ? await db.query<{ id: string; role: string; name: string; email: string; staff_name: string | null }>(
      `SELECT m.id, m.role, u.name, u.email, s.display_name AS staff_name FROM memberships m JOIN users u ON u.id = m.user_id
         LEFT JOIN staff s ON s.id = m.staff_id ORDER BY m.created_at`) : [],
  }));
  const active = staff.filter((s) => s.active).length;
  const atLimit = ctx.plan.max_staff != null && active >= ctx.plan.max_staff;
  return (
    <div>
      <PageHeader title="Team" subtitle={`${active} of ${ctx.plan.max_staff ?? "unlimited"} team members on your ${ctx.plan.name} plan`} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Team members">
            <ul className="divide-y divide-line">
              {staff.map((s) => (
                <li key={s.id}><Link href={`/app/staff/${s.id}`} className={`flex flex-wrap items-center gap-3 py-3 text-sm hover:bg-canvas ${s.active ? "" : "opacity-50"}`}>
                  <span className="grid h-9 w-9 place-items-center rounded-full text-sm font-bold text-white" style={{ background: s.color }}>{s.display_name.slice(0, 1)}</span>
                  <span className="flex-1"><span className="font-medium">{s.display_name}</span> <span className="text-muted">{s.title}</span>
                    <span className="block text-xs text-muted">{s.days.length ? s.days.map((d) => WEEKDAYS[d - 1]).join(" ") : "No working hours set"}</span></span>
                  {!s.active && <Badge>inactive</Badge>}
                  {s.active && !s.bookable && <Badge>not bookable online</Badge>}
                  {s.employment !== "employed" && <Badge tone="violet">{s.employment.replace("_", " ")}</Badge>}
                  {s.user_id && <Badge tone="brand">has login</Badge>}
                </Link></li>
              ))}
            </ul>
          </Card>
          {ctx.can("team.manage") && (
            <Card title="Who can sign in">
              <table className="dtable">
                <thead><tr><th>Person</th><th>Diary column</th><th>Access</th></tr></thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td>{m.name}<div className="text-xs text-muted">{m.email}</div></td>
                      <td className="text-muted">{m.staff_name ?? "—"}</td>
                      <td>
                        <ActionForm action={changeRoleAction} className="flex gap-1">
                          <input type="hidden" name="membershipId" value={m.id} />
                          <select name="role" defaultValue={m.role} className="input py-1 text-xs">
                            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                            <option value="remove">Remove access</option>
                          </select>
                          <Submit className="btn-ghost btn-sm">Update</Submit>
                        </ActionForm>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 rounded-lg bg-canvas p-3 text-xs text-muted">
                <strong>Owner</strong>: everything incl. billing. <strong>Manager</strong>: everything except billing and erasing clients.{" "}
                <strong>Receptionist</strong>: diary, clients and checkout. <strong>Stylist</strong>: own diary, client info and checkout.
              </div>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          {ctx.can("staff.manage") && (
            <Card title="Add team member">
              {atLimit ? (
                <p className="text-sm">You've reached your plan's limit. <Link href="/app/billing" className="link">Upgrade</Link> to add more.</p>
              ) : (
                <ActionForm action={createStaffAction} className="space-y-3">
                  <input name="display_name" className="input" placeholder="Name shown to clients" required />
                  <input name="title" className="input" placeholder="Job title, e.g. Senior stylist" />
                  <input name="email" type="email" className="input" placeholder="Email (optional)" />
                  <input name="phone" type="tel" className="input" placeholder="Mobile (optional)" />
                  <select name="employment" className="input"><option value="employed">Employed</option><option value="self_employed">Self-employed</option><option value="chair_rental">Chair rental</option></select>
                  <div className="flex items-center gap-2"><input type="color" name="color" defaultValue="#2f80ed" className="h-9 w-12 rounded border border-line" aria-label="Diary colour" /><span className="text-sm text-muted">Diary colour</span></div>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="bookable" defaultChecked className="accent-[#0e6b6b]" /> Bookable online</label>
                  <Submit>Add</Submit>
                </ActionForm>
              )}
            </Card>
          )}
          {ctx.can("team.manage") && (
            <Card title="Give someone a login">
              <ActionForm action={inviteAction} resetOnSuccess className="space-y-3">
                <input name="name" className="input" placeholder="Name" />
                <input name="email" type="email" className="input" placeholder="Email" required />
                <select name="role" className="input" defaultValue="staff">{ROLES.filter((r) => r !== "owner" || ctx.role === "owner").map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>
                <select name="staffId" className="input" defaultValue=""><option value="">Not linked to a diary column</option>{staff.filter((s) => s.active && !s.user_id).map((s) => <option key={s.id} value={s.id}>Diary: {s.display_name}</option>)}</select>
                <Submit>Send invitation</Submit>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
