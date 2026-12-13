"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, int, pence, safe, str } from "@/core/action";
import { isUniqueViolation } from "@/core/db";
import { UserError } from "@/core/errors";
import { salonAction } from "@/salon/context";
import { adjustStock, saveProduct, sellProduct, unsellProduct } from "@/salon/stock";

const fields = (f: FormData) => ({
  name: str(f, "name"), brand: str(f, "brand"), barcode: str(f, "barcode"),
  kind: (str(f, "kind") === "professional" ? "professional" : "retail") as "retail" | "professional",
  cost_pence: pence(f, "cost"), price_pence: pence(f, "price"), reorder_level: int(f, "reorder_level"),
});

export async function saveProductAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("services.manage", "stock");
    const id = str(f, "id") || null;
    try {
      await ctx.db((db) => saveProduct(db, id, fields(f), id ? undefined : { qty: int(f, "opening"), userId: ctx.user.userId }));
    } catch (e) {
      if (isUniqueViolation(e)) throw new UserError("Another product already has that barcode.");
      throw e;
    }
    revalidatePath("/app/stock");
    return { ok: id ? "Product saved." : "Product added." };
  });
}

export async function archiveProductAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("services.manage", "stock");
    const active = str(f, "active") === "true";
    await ctx.db((db) => db.query(`UPDATE products SET active = $2 WHERE id = $1`, [str(f, "id"), active]));
    revalidatePath("/app/stock");
    return { ok: active ? "Product restored." : "Product archived." };
  });
}

export async function adjustStockAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.take", "stock");
    const mode = str(f, "mode") as "received" | "used" | "damaged" | "count";
    if (!["received", "used", "damaged", "count"].includes(mode)) throw new UserError("Choose what happened.");
    if (mode === "count" && !ctx.can("services.manage")) throw new UserError("Only managers can do a stock count.");
    const level = await ctx.db((db) => adjustStock(db, { productId: str(f, "id"), mode, qty: int(f, "qty", -1), note: str(f, "note") || null, userId: ctx.user.userId }));
    revalidatePath("/app/stock");
    return { ok: `Stock updated: ${level} now in stock.` };
  });
}

export async function sellProductAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.take", "stock");
    const id = str(f, "id");
    await ctx.db((db) => sellProduct(db, { appointmentId: id, productId: str(f, "productId"), qty: int(f, "qty", 1), userId: ctx.user.userId, actorLabel: ctx.user.name }));
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Added to the bill." };
  });
}

export async function unsellProductAction(_: ActionState, f: FormData): Promise<ActionState> {
  return safe(async () => {
    const ctx = await salonAction("payments.take", "stock");
    const id = str(f, "id");
    await ctx.db((db) => unsellProduct(db, { appointmentId: id, movementId: str(f, "movementId"), userId: ctx.user.userId, actorLabel: ctx.user.name }));
    revalidatePath(`/app/appointments/${id}`);
    return { ok: "Removed from the bill and put back in stock." };
  });
}
