import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePools, withTenant } from "@/core/db";
import { createAppointment, planManualItems } from "@/salon/appointments";
import { appointmentBalance, recordPayment } from "@/salon/payments";
import { adjustStock, productSalesFor, saveProduct, sellProduct, unsellProduct } from "@/salon/stock";
import { at, makeSalon, nextWeekday, resetDb } from "./helpers";

let S: Awaited<ReturnType<typeof makeSalon>>, T: Awaited<ReturnType<typeof makeSalon>>;
beforeAll(async () => {
  await resetDb();
  S = await makeSalon("Stocky");
  T = await makeSalon("Other");
});
afterAll(closePools);

describe("stock control", () => {
  it("tracks deliveries, salon use, counts and sales on a bill", async () => {
    await withTenant(S.salonId, null, async (db) => {
      const owner = (await db.one<{ user_id: string }>(`SELECT user_id FROM memberships LIMIT 1`)).user_id;
      const shampoo = await saveProduct(db, null, { name: "Shampoo", brand: "", barcode: "123", kind: "retail", cost_pence: 500, price_pence: 1500, reorder_level: 2 }, { qty: 5, userId: owner });
      const level = async () => (await db.one<{ stock_qty: number }>(`SELECT stock_qty FROM products WHERE id = $1`, [shampoo])).stock_qty;
      expect(await level()).toBe(5);
      await adjustStock(db, { productId: shampoo, mode: "received", qty: 3, userId: owner });
      await adjustStock(db, { productId: shampoo, mode: "used", qty: 1, userId: owner });
      expect(await level()).toBe(7);
      await adjustStock(db, { productId: shampoo, mode: "count", qty: 6, userId: owner });
      expect(await level()).toBe(6);
      await expect(saveProduct(db, null, { name: "Free", brand: "", barcode: "", kind: "retail", cost_pence: 0, price_pence: 0, reorder_level: 0 })).rejects.toThrow(/price/);

      const day = nextWeekday(6);
      const items = await planManualItems(db, [{ serviceId: S.svc("Cut & finish"), staffId: S.staffId }], at(day, "10:00"));
      const appt = await createAppointment(db, { customerId: null, items, source: "salon", actor: { userId: owner, label: "Owner" }, notify: false });
      const before = await appointmentBalance(db, appt.id);
      await sellProduct(db, { appointmentId: appt.id, productId: shampoo, qty: 2, userId: owner, actorLabel: "Owner" });
      expect(await level()).toBe(4);
      expect((await appointmentBalance(db, appt.id)).outstanding).toBe(before.outstanding + 3000);
      await expect(sellProduct(db, { appointmentId: appt.id, productId: shampoo, qty: 9, userId: owner, actorLabel: "Owner" })).rejects.toThrow(/Only 4/);

      const [sale] = await productSalesFor(db, appt.id);
      expect(sale).toMatchObject({ name: "Shampoo", qty: 2, unit_price_pence: 1500 });
      await unsellProduct(db, { appointmentId: appt.id, movementId: sale.id, userId: owner, actorLabel: "Owner" });
      expect(await level()).toBe(6);
      expect((await appointmentBalance(db, appt.id)).outstanding).toBe(before.outstanding);
      expect(await productSalesFor(db, appt.id)).toEqual([]);

      // once paid for, a sale can't be quietly removed
      await sellProduct(db, { appointmentId: appt.id, productId: shampoo, qty: 1, userId: owner, actorLabel: "Owner" });
      const bal = await appointmentBalance(db, appt.id);
      await recordPayment(db, { appointmentId: appt.id, method: "cash", amountPence: bal.outstanding, userId: owner, actorLabel: "Owner" });
      const [paid] = await productSalesFor(db, appt.id);
      await expect(unsellProduct(db, { appointmentId: appt.id, movementId: paid.id, userId: owner, actorLabel: "Owner" })).rejects.toThrow(/Refund/);
    });
  });

  it("products are private to each salon", async () => {
    const seen = await withTenant(T.salonId, null, (db) => db.query(`SELECT id FROM products`));
    expect(seen.length).toBe(0);
  });
});
