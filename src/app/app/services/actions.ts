"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, bool, int, pence, safe, str } from "@/core/action";
import { salonAction } from "@/salon/context";

const svcSchema = z.object({
  name: z.string().trim().min(1, "Enter a service name").max(100),
  description: z.string().trim().max(1000).transform((v) => v || null),
  category_id: z.string().uuid().or(z.literal("")).transform((v) => v || null),
  active_min: z.number().int().min(5, "Duration must be at least 5 minutes").max(600),
  processing_min: z.number().int().min(0).max(600),
  finish_min: z.number().int().min(0).max(600),
  buffer_min: z.number().int().min(0).max(120),
  price_pence: z.number().int().min(0),
  vat_rate_bp: z.number().int().min(0).max(10000),
  deposit_type: z.enum(["none", "fixed", "percent", "full"]),
  deposit_value: z.number().int().min(0),
});

function parse(f: FormData) {
  const depositType = str(f, "deposit_type") || "none";
  return {
    ...svcSchema.parse({
      name: str(f, "name"), description: str(f, "description"), category_id: str(f, "category_id"),
      active_min: int(f, "active_min"), processing_min: int(f, "processing_min"), finish_min: int(f, "finish_min"), buffer_min: int(f, "buffer_min"),
      price_pence: pence(f, "price"), vat_rate_bp: Math.round(Number(str(f, "vat_rate") || "20") * 100),
      deposit_type: depositType, deposit_value: depositType === "fixed" ? pence(f, "deposit_value") : int(f, "deposit_value"),
    }),
    price_from: bool(f, "price_from"),
    online_bookable: bool(f, "online_bookable"),
    new_clients_only: bool(f, "new_clients_only"),
    patch_test_required: bool(f, "patch_test_required"),
    active: bool(f, "active"),
    staff: f.getAll("staff").map(String),
  };
}

export async function saveServiceAction(_: ActionState, f: FormData): Promise<ActionState> {
  let newId = "";
  const r = await safe(async () => {
    const ctx = await salonAction("services.manage", "services");
    const s = parse(f);
    const id = str(f, "id");
    await ctx.db(async (db) => {
      const vals = [s.name, s.description, s.category_id, s.active_min, s.processing_min, s.finish_min, s.buffer_min, s.price_pence, s.price_from,
        s.vat_rate_bp, s.deposit_type, s.deposit_value, s.online_bookable, s.new_clients_only, s.patch_test_required, s.active];
      let sid = id;
      if (id) {
        await db.query(
          `UPDATE services SET name=$2, description=$3, category_id=$4, active_min=$5, processing_min=$6, finish_min=$7, buffer_min=$8, price_pence=$9,
             price_from=$10, vat_rate_bp=$11, deposit_type=$12, deposit_value=$13, online_bookable=$14, new_clients_only=$15, patch_test_required=$16, active=$17
           WHERE id = $1`, [id, ...vals]);
      } else {
        sid = (await db.one<{ id: string }>(
          `INSERT INTO services (salon_id, name, description, category_id, active_min, processing_min, finish_min, buffer_min, price_pence, price_from,
             vat_rate_bp, deposit_type, deposit_value, online_bookable, new_clients_only, patch_test_required, active)
           VALUES (app_salon_id(), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, vals)).id;
        newId = sid;
      }
      await db.query(`DELETE FROM staff_services WHERE service_id = $1 AND NOT (staff_id = ANY($2::uuid[]))`, [sid, s.staff]);
      for (const st of s.staff) {
        await db.query(`INSERT INTO staff_services (salon_id, staff_id, service_id) VALUES (app_salon_id(), $1, $2) ON CONFLICT DO NOTHING`, [st, sid]);
      }
    });
    revalidatePath("/app/services");
    return { ok: "Service saved." };
  });
  if (r?.error || !newId) return r;
  redirect("/app/services");
}

export async function saveCategoryAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("services.manage", "services");
    const name = str(f, "name");
    if (!name) return { error: "Enter a category name." };
    const id = str(f, "id");
    await ctx.db((db) => id
      ? db.query(`UPDATE service_categories SET name = $2, sort = $3 WHERE id = $1`, [id, name, int(f, "sort")])
      : db.query(`INSERT INTO service_categories (salon_id, name, sort) VALUES (app_salon_id(), $1, (SELECT COALESCE(max(sort),0)+1 FROM service_categories))`, [name]));
    revalidatePath("/app/services");
    return { ok: "Category saved." };
  });
}

export async function deleteCategoryAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("services.manage", "services");
    await ctx.db((db) => db.query(`DELETE FROM service_categories WHERE id = $1`, [str(f, "id")]));
    revalidatePath("/app/services");
    return { ok: "Category removed. Its services are now uncategorised." };
  });
}
