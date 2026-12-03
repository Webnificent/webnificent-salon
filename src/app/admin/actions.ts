"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, bool, int, pence, safe, str } from "@/core/action";
import { requireSuperAdmin } from "@/core/auth/session";
import { system, systemTx } from "@/core/db";
import { UserError } from "@/core/errors";
import { FEATURES } from "@/core/features";
import { audit } from "@/core/audit";

async function admin() {
  return requireSuperAdmin();
}

export async function adminUpdateSalonAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const a = await admin();
    const id = str(f, "id");
    const op = str(f, "op");
    await systemTx(async (db) => {
      if (op === "plan") {
        const plan = str(f, "plan");
        if (!(await db.maybe(`SELECT 1 FROM plans WHERE code = $1`, [plan]))) throw new UserError("Unknown plan.");
        await db.query(`UPDATE salons SET plan_code = $2 WHERE id = $1`, [id, plan]);
      } else if (op === "status") {
        const st = str(f, "status");
        if (!["trialing", "active", "past_due", "cancelled", "suspended"].includes(st)) throw new UserError("Unknown status.");
        await db.query(`UPDATE salons SET subscription_status = $2 WHERE id = $1`, [id, st]);
      } else if (op === "trial") {
        await db.query(`UPDATE salons SET subscription_status = 'trialing', trial_ends_at = GREATEST(COALESCE(trial_ends_at, now()), now()) + ($2 || ' days')::interval WHERE id = $1`, [id, String(Math.max(1, Math.min(int(f, "days"), 90)))]);
      } else if (op === "sms") {
        await db.query(`UPDATE salons SET sms_credits = GREATEST(0, sms_credits + $2) WHERE id = $1`, [id, int(f, "credits")]);
      } else if (op === "features") {
        await db.query(`DELETE FROM salon_feature_overrides WHERE salon_id = $1`, [id]);
        for (const k of Object.keys(FEATURES)) {
          const v = str(f, `f_${k}`);
          if (v === "on" || v === "off") await db.query(`INSERT INTO salon_feature_overrides (salon_id, feature, enabled) VALUES ($1, $2, $3)`, [id, k, v === "on"]);
        }
      } else throw new UserError("Unknown operation.");
      await audit(db, { salonId: id, actorUserId: a.userId, action: `admin.${op}`, data: Object.fromEntries([...f.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)])) });
    });
    revalidatePath(`/admin/salons/${id}`);
    return { ok: "Updated." };
  });
}

export async function adminUpdatePlanAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const a = await admin();
    const code = str(f, "code");
    const features = Object.keys(FEATURES).filter((k) => bool(f, `f_${k}`));
    const maxStaff = str(f, "max_staff");
    await system.query(
      `UPDATE plans SET name = $2, price_pence = $3, max_staff = $4, max_locations = $5, features = $6, stripe_price_id = NULLIF($7, ''), public = $8 WHERE code = $1`,
      [code, str(f, "name"), pence(f, "price"), maxStaff === "" ? null : Number(maxStaff), Math.max(1, int(f, "max_locations", 1)), features, str(f, "stripe_price_id"), bool(f, "public")]);
    await audit(system, { salonId: null, actorUserId: a.userId, action: "admin.plan_updated", entityId: code });
    revalidatePath("/admin/plans");
    return { ok: "Plan saved." };
  });
}
