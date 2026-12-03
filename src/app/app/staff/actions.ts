"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionState, bool, safe, str } from "@/core/action";
import { system, systemTx } from "@/core/db";
import { ForbiddenError, UserError } from "@/core/errors";
import { randomToken, sha256 } from "@/core/crypto";
import { emailProvider } from "@/core/notify/providers";
import { ROLES, type Role } from "@/core/rbac";
import { audit } from "@/core/audit";
import { salonAction } from "@/salon/context";
import { createStaff, setStaffHours, setStaffServices, staffSchema } from "@/salon/staff";
import { appUrl } from "@/salon/notifications";

function staffInput(f: FormData) {
  return staffSchema.parse({
    display_name: str(f, "display_name"), email: str(f, "email"), phone: str(f, "phone"), title: str(f, "title"), bio: str(f, "bio"),
    color: str(f, "color") || "#0e6b6b", employment: str(f, "employment") || "employed", bookable: bool(f, "bookable"),
  });
}

export async function createStaffAction(_: ActionState, f: FormData): Promise<ActionState> {
  let id = "";
  const r = await safe(async () => {
    const ctx = await salonAction("staff.manage", "staff");
    const input = staffInput(f);
    id = await ctx.db(async (db) => {
      const s = await createStaff(db, input, ctx.plan.max_staff);
      // default: salon opening hours, all services
      await db.query(`INSERT INTO staff_hours (salon_id, staff_id, weekday, starts, ends) SELECT app_salon_id(), $1, weekday, opens, closes FROM opening_hours`, [s.id]);
      await db.query(`INSERT INTO staff_services (salon_id, staff_id, service_id) SELECT app_salon_id(), $1, id FROM services WHERE active`, [s.id]);
      return s.id;
    });
  });
  if (r?.error) return r;
  redirect(`/app/staff/${id}?created=1`);
}

export async function updateStaffAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("staff.manage", "staff");
    const input = staffInput(f);
    const id = str(f, "id");
    const active = bool(f, "active");
    await ctx.db(async (db) => {
      if (active) {
        const was = await db.one<{ active: boolean }>(`SELECT active FROM staff WHERE id = $1`, [id]);
        if (!was.active && ctx.plan.max_staff != null) {
          const n = (await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM staff WHERE active`)).n;
          if (n >= ctx.plan.max_staff) throw new UserError(`Your plan includes up to ${ctx.plan.max_staff} team members.`);
        }
      }
      await db.query(
        `UPDATE staff SET display_name=$2, email=$3, phone=$4, title=$5, bio=$6, color=$7, employment=$8, bookable=$9, active=$10 WHERE id = $1`,
        [id, input.display_name, input.email, input.phone, input.title, input.bio, input.color, input.employment, input.bookable, active]);
    });
    revalidatePath(`/app/staff/${id}`);
    return { ok: "Saved." };
  });
}

export async function saveHoursAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("staff.manage", "staff");
    const id = str(f, "id");
    const hours: { weekday: number; starts: string; ends: string }[] = [];
    for (let d = 1; d <= 7; d++) {
      for (const k of [1, 2]) {
        if (!bool(f, `on_${d}`)) continue;
        const s = str(f, `s${k}_${d}`), e = str(f, `e${k}_${d}`);
        if (s && e) hours.push({ weekday: d, starts: s, ends: e });
      }
    }
    await ctx.db((db) => setStaffHours(db, id, hours));
    revalidatePath(`/app/staff/${id}`);
    return { ok: "Working hours saved." };
  });
}

export async function saveStaffServicesAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("staff.manage", "staff");
    const id = str(f, "id");
    await ctx.db((db) => setStaffServices(db, id, f.getAll("service").map(String)));
    revalidatePath(`/app/staff/${id}`);
    return { ok: "Services saved." };
  });
}

export async function reviewTimeOffAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("staff.manage", "staff");
    const decision = str(f, "decision");
    if (!["approved", "declined"].includes(decision)) throw new UserError("Unknown decision.");
    await ctx.db((db) => db.query(`UPDATE staff_time_off SET status = $2 WHERE id = $1`, [str(f, "timeOffId"), decision]));
    revalidatePath(`/app/staff/${str(f, "id")}`);
    return { ok: `Request ${decision}.` };
  });
}

/** Give a team member a login: creates/links a user account and emails them an invitation. */
export async function inviteAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("team.manage");
    const role = str(f, "role") as Role;
    if (!ROLES.includes(role)) throw new UserError("Choose a role.");
    if (role === "owner" && ctx.role !== "owner") throw new ForbiddenError("Only owners can add owners.");
    const staffId = str(f, "staffId") || null;
    const email = str(f, "email").toLowerCase();
    const name = str(f, "name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Enter a valid email.");
    // user accounts are platform-level; membership is tenant-level
    const { userId, token } = await systemTx(async (db) => {
      let u = await db.maybe<{ id: string; password_hash: string | null }>(`SELECT id, password_hash FROM users WHERE email = $1`, [email]);
      if (!u) u = await db.one(`INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id, password_hash`, [email, name || email.split("@")[0]]);
      let token: string | null = null;
      if (!u!.password_hash) {
        token = randomToken();
        await db.query(`INSERT INTO auth_tokens (id, user_id, purpose, expires_at) VALUES ($1, $2, 'password_reset', now() + interval '7 days')`, [sha256(token), u!.id]);
      }
      return { userId: u!.id, token };
    });
    await ctx.db(async (db) => {
      const existing = await db.maybe(`SELECT 1 FROM memberships WHERE user_id = $1`, [userId]);
      if (existing) throw new UserError("This person already has access to your salon.");
      await db.query(`INSERT INTO memberships (salon_id, user_id, role, staff_id) VALUES (app_salon_id(), $1, $2, $3)`, [userId, role, staffId]);
      if (staffId) await db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [staffId, userId]);
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "team.invite", data: { email, role } });
    });
    const link = token ? `${appUrl()}/reset-password/${token}` : `${appUrl()}/login`;
    await emailProvider().send({
      to: email, subject: `You've been added to ${ctx.salon.name} on Webnificent`,
      text: `Hi${name ? ` ${name}` : ""},\n\n${ctx.user.name} has given you access to ${ctx.salon.name}.\n\n${token ? "Set your password to get started" : "Sign in"}: ${link}\n\nWebnificent`,
    });
    revalidatePath("/app/staff");
    const dev = process.env.NODE_ENV !== "production" && process.env.EMAIL_PROVIDER !== "resend" ? ` (Development mode link: ${link})` : "";
    return { ok: `Invitation sent to ${email}.${dev}` };
  });
}

export async function changeRoleAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("team.manage");
    const membershipId = str(f, "membershipId");
    const role = str(f, "role");
    await ctx.db(async (db) => {
      const m = await db.one<{ role: Role; user_id: string }>(`SELECT role, user_id FROM memberships WHERE id = $1`, [membershipId]);
      if ((m.role === "owner" || role === "owner") && ctx.role !== "owner") throw new ForbiddenError("Only owners can change owners.");
      const owners = (await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM memberships WHERE role = 'owner'`)).n;
      if (m.role === "owner" && role !== "owner" && owners <= 1) throw new UserError("Your salon needs at least one owner.");
      if (role === "remove") {
        if (m.role === "owner" && owners <= 1) throw new UserError("Your salon needs at least one owner.");
        await db.query(`DELETE FROM memberships WHERE id = $1`, [membershipId]);
        await db.query(`UPDATE staff SET user_id = NULL WHERE user_id = $1`, [m.user_id]);
      } else {
        if (!ROLES.includes(role as Role)) throw new UserError("Choose a role.");
        await db.query(`UPDATE memberships SET role = $2 WHERE id = $1`, [membershipId, role]);
      }
      await audit(db, { salonId: ctx.salon.id, actorUserId: ctx.user.userId, action: "team.role", entityId: membershipId, data: { role } });
    });
    // ends the removed person's active sessions on this salon
    if (role === "remove") await system.query(`UPDATE sessions SET active_salon_id = NULL WHERE active_salon_id = $1 AND user_id NOT IN (SELECT user_id FROM memberships WHERE salon_id = $1)`, [ctx.salon.id]);
    revalidatePath("/app/staff");
    return { ok: "Access updated." };
  });
}
