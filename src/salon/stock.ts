import { z } from "zod";
import type { Db } from "@/core/db";
import { NotFoundError, UserError } from "@/core/errors";
import { logEvent } from "./appointments";

/**
 * Stock control. Products are retail (sold to clients) or professional (used in services). Stock
 * levels only change through movements: deliveries in, sales and salon use out, and counted
 * adjustments, so every level has a history behind it.
 */
export type Product = {
  id: string; name: string; brand: string | null; barcode: string | null; kind: "retail" | "professional";
  cost_pence: number; price_pence: number; stock_qty: number; reorder_level: number; active: boolean;
};

export const REASON_LABEL: Record<string, string> = {
  received: "Delivery received", sold: "Sold", used: "Used in salon", adjustment: "Stock count", returned: "Returned by client", damaged: "Damaged / written off",
};

export const productInput = z.object({
  name: z.string().trim().min(1, "Enter a product name").max(120),
  brand: z.string().trim().max(80).transform((x) => x || null),
  barcode: z.string().trim().max(40).transform((x) => x || null),
  kind: z.enum(["retail", "professional"]),
  cost_pence: z.number().int().min(0),
  price_pence: z.number().int().min(0),
  reorder_level: z.number().int().min(0).max(100000),
});

export async function saveProduct(db: Db, id: string | null, raw: z.input<typeof productInput>, opening?: { qty: number; userId: string }) {
  const v = productInput.parse(raw);
  if (v.kind === "retail" && v.price_pence <= 0) throw new UserError("Set a selling price for retail products.");
  if (id) {
    await db.query(
      `UPDATE products SET name=$2, brand=$3, barcode=$4, kind=$5, cost_pence=$6, price_pence=$7, reorder_level=$8 WHERE id=$1`,
      [id, v.name, v.brand, v.barcode, v.kind, v.cost_pence, v.price_pence, v.reorder_level]);
    return id;
  }
  const p = await db.one<{ id: string }>(
    `INSERT INTO products (salon_id, name, brand, barcode, kind, cost_pence, price_pence, reorder_level)
     VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [v.name, v.brand, v.barcode, v.kind, v.cost_pence, v.price_pence, v.reorder_level]);
  if (opening && opening.qty > 0) await moveStock(db, { productId: p.id, change: opening.qty, reason: "received", note: "Opening stock", userId: opening.userId });
  return p.id;
}

/** Apply one stock movement and update the level, atomically. Returns the new level. */
export async function moveStock(
  db: Db,
  m: { productId: string; change: number; reason: keyof typeof REASON_LABEL; appointmentId?: string | null; unitPricePence?: number | null; note?: string | null; userId: string | null },
) {
  if (!Number.isInteger(m.change) || m.change === 0) throw new UserError("Enter a quantity.");
  const p = await db.maybe<{ stock_qty: number }>(`UPDATE products SET stock_qty = stock_qty + $2 WHERE id = $1 RETURNING stock_qty`, [m.productId, m.change]);
  if (!p) throw new NotFoundError("Product");
  await db.query(
    `INSERT INTO stock_movements (salon_id, product_id, change, reason, appointment_id, unit_price_pence, note, created_by)
     VALUES (app_salon_id(), $1, $2, $3, $4, $5, $6, $7)`,
    [m.productId, m.change, m.reason, m.appointmentId ?? null, m.unitPricePence ?? null, m.note ?? null, m.userId]);
  return p.stock_qty;
}

/** Record a delivery, salon use, write-off or a stock count. A count sets the level to what was counted. */
export async function adjustStock(db: Db, input: { productId: string; mode: "received" | "used" | "damaged" | "count"; qty: number; note?: string | null; userId: string }) {
  if (!Number.isInteger(input.qty) || input.qty < 0) throw new UserError("Enter a whole number.");
  if (input.mode === "count") {
    const p = await db.maybe<{ stock_qty: number }>(`SELECT stock_qty FROM products WHERE id = $1 FOR UPDATE`, [input.productId]);
    if (!p) throw new NotFoundError("Product");
    const diff = input.qty - p.stock_qty;
    if (diff === 0) return p.stock_qty;
    return moveStock(db, { productId: input.productId, change: diff, reason: "adjustment", note: input.note, userId: input.userId });
  }
  if (input.qty === 0) throw new UserError("Enter a quantity.");
  const sign = input.mode === "received" ? 1 : -1;
  return moveStock(db, { productId: input.productId, change: sign * input.qty, reason: input.mode, note: input.note, userId: input.userId });
}

/**
 * Sell retail products as part of an appointment's bill: takes them out of stock and adds them to
 * what the client owes, so they're paid with the rest at checkout.
 */
export async function sellProduct(db: Db, input: { appointmentId: string; productId: string; qty: number; userId: string; actorLabel: string }) {
  if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > 100) throw new UserError("Choose how many.");
  const p = await db.maybe<Product>(`SELECT * FROM products WHERE id = $1 AND active FOR UPDATE`, [input.productId]);
  if (!p || p.kind !== "retail") throw new UserError("Choose a retail product.");
  if (p.stock_qty < input.qty) throw new UserError(`Only ${Math.max(0, p.stock_qty)} ${p.name} left in stock.`);
  const a = await db.maybe<{ status: string }>(`SELECT status FROM appointments WHERE id = $1 FOR UPDATE`, [input.appointmentId]);
  if (!a) throw new NotFoundError("Appointment");
  if (a.status === "cancelled" || a.status === "no_show") throw new UserError("This appointment did not go ahead.");
  await moveStock(db, { productId: p.id, change: -input.qty, reason: "sold", appointmentId: input.appointmentId, unitPricePence: p.price_pence, userId: input.userId });
  await db.query(`UPDATE appointments SET total_pence = total_pence + $2 WHERE id = $1`, [input.appointmentId, p.price_pence * input.qty]);
  await logEvent(db, input.appointmentId, { userId: input.userId, label: input.actorLabel }, "product_sold", { product: p.name, qty: input.qty });
}

/** Take a product sale back off a bill (e.g. added by mistake): returns it to stock. */
export async function unsellProduct(db: Db, input: { appointmentId: string; movementId: string; userId: string; actorLabel: string }) {
  const m = await db.maybe<{ product_id: string; change: number; unit_price_pence: number; name: string }>(
    `SELECT m.product_id, m.change, m.unit_price_pence, p.name FROM stock_movements m JOIN products p ON p.id = m.product_id
      WHERE m.id = $1 AND m.appointment_id = $2 AND m.reason = 'sold'`, [input.movementId, input.appointmentId]);
  if (!m) throw new NotFoundError("Product sale");
  const qty = -m.change;
  const bal = await db.one<{ due: number; paid: number }>(
    `SELECT (a.total_pence - a.discount_pence) AS due,
            COALESCE((SELECT SUM(CASE WHEN kind = 'refund' THEN -amount_pence ELSE amount_pence END) FROM payments
                       WHERE appointment_id = a.id AND status = 'succeeded' AND kind IN ('deposit','payment','refund')), 0)::int AS paid
       FROM appointments a WHERE a.id = $1`, [input.appointmentId]);
  if (bal.due - m.unit_price_pence * qty < bal.paid) throw new UserError("This has already been paid for. Refund the client first.");
  await moveStock(db, { productId: m.product_id, change: qty, reason: "returned", appointmentId: input.appointmentId, note: "Removed from bill", userId: input.userId });
  await db.query(`UPDATE stock_movements SET appointment_id = NULL WHERE id = $1`, [input.movementId]);
  await db.query(`UPDATE appointments SET total_pence = total_pence - $2 WHERE id = $1`, [input.appointmentId, m.unit_price_pence * qty]);
  await logEvent(db, input.appointmentId, { userId: input.userId, label: input.actorLabel }, "product_removed", { product: m.name, qty });
}

export async function productSalesFor(db: Db, appointmentId: string) {
  return db.query<{ id: string; name: string; qty: number; unit_price_pence: number }>(
    `SELECT m.id, p.name, -m.change AS qty, m.unit_price_pence FROM stock_movements m JOIN products p ON p.id = m.product_id
      WHERE m.appointment_id = $1 AND m.reason = 'sold' ORDER BY m.created_at`, [appointmentId]);
}
