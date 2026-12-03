import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePools, system, withTenant, withUser } from "@/core/db";
import { makeSalon, resetDb } from "./helpers";

/**
 * The critical requirement: one salon can never read or change another salon's data.
 * These tests run as the runtime database role, exactly like the app.
 */
let A: Awaited<ReturnType<typeof makeSalon>>;
let B: Awaited<ReturnType<typeof makeSalon>>;
let custB: string;

beforeAll(async () => {
  await resetDb();
  A = await makeSalon("Alpha");
  B = await makeSalon("Bravo");
  await withTenant(A.salonId, null, (db) => db.query(`INSERT INTO customers (salon_id, first_name, email) VALUES (app_salon_id(), 'Ann', 'ann@a.com')`));
  custB = (await withTenant(B.salonId, null, (db) =>
    db.one<{ id: string }>(`INSERT INTO customers (salon_id, first_name, email) VALUES (app_salon_id(), 'Bea', 'bea@b.com') RETURNING id`))).id;
});
afterAll(closePools);

const TENANT_TABLES = ["locations", "opening_hours", "staff", "staff_hours", "staff_time_off", "service_categories", "services",
  "staff_services", "customers", "appointments", "appointment_items", "staff_busy", "appointment_events", "waitlist", "payments",
  "notification_templates", "notifications", "memberships", "salon_domains", "audit_log", "subscription_invoices", "salon_feature_overrides"];

describe("tenant isolation", () => {
  it("every tenant table has row-level security enabled", async () => {
    const rows = await system.query<{ relname: string; relrowsecurity: boolean }>(
      `SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1) AND relkind = 'r'`, [TENANT_TABLES]);
    expect(rows).toHaveLength(TENANT_TABLES.length);
    for (const r of rows) expect(r.relrowsecurity, r.relname).toBe(true);
  });

  it("no salon_id-bearing table is missing from the RLS list", async () => {
    const rows = await system.query<{ table_name: string }>(
      `SELECT DISTINCT c.table_name FROM information_schema.columns c JOIN pg_class p ON p.relname = c.table_name
        WHERE c.table_schema = 'public' AND c.column_name = 'salon_id' AND p.relkind = 'r' AND NOT p.relrowsecurity`);
    expect(rows.map((r) => r.table_name)).toEqual([]);
  });

  it("a salon only sees its own rows", async () => {
    const seen = await withTenant(A.salonId, null, (db) => db.query<{ first_name: string; salon_id: string }>(`SELECT first_name, salon_id FROM customers`));
    expect(seen.map((c) => c.first_name)).toEqual(["Ann"]);
    for (const t of TENANT_TABLES) {
      const col = t === "salons" ? "id" : "salon_id";
      const rows = await withTenant(A.salonId, null, (db) => db.query<{ s: string }>(`SELECT ${col} AS s FROM ${t}`));
      for (const r of rows) expect(r.s, t).toBe(A.salonId);
    }
  });

  it("cannot fetch another salon's record even by exact id", async () => {
    const r = await withTenant(A.salonId, null, (db) => db.maybe(`SELECT * FROM customers WHERE id = $1`, [custB]));
    expect(r).toBeNull();
  });

  it("cannot update or delete another salon's rows", async () => {
    const upd = await withTenant(A.salonId, null, (db) => db.query(`UPDATE customers SET first_name = 'pwned' WHERE id = $1 RETURNING id`, [custB]));
    const del = await withTenant(A.salonId, null, (db) => db.query(`DELETE FROM customers WHERE id = $1 RETURNING id`, [custB]));
    expect(upd).toHaveLength(0);
    expect(del).toHaveLength(0);
    const still = await system.one<{ first_name: string }>(`SELECT first_name FROM customers WHERE id = $1`, [custB]);
    expect(still.first_name).toBe("Bea");
  });

  it("cannot insert rows into another salon", async () => {
    await expect(withTenant(A.salonId, null, (db) =>
      db.query(`INSERT INTO customers (salon_id, first_name) VALUES ($1, 'Mallory')`, [B.salonId]))).rejects.toThrow(/row-level security/);
  });

  it("cannot link records across salons (composite foreign keys)", async () => {
    // A's appointment pointing at B's customer must fail even if RLS were bypassed
    await expect(system.query(
      `INSERT INTO appointments (salon_id, customer_id, ref, starts_at, ends_at) VALUES ($1, $2, 'XFK001', now(), now() + interval '1 hour')`,
      [A.salonId, custB])).rejects.toThrow(/foreign key/);
  });

  it("without a salon context nothing is visible", async () => {
    const rows = await withUser("00000000-0000-0000-0000-000000000000", (db) => db.query(`SELECT * FROM customers`));
    expect(rows).toHaveLength(0);
    const salons = await withUser("00000000-0000-0000-0000-000000000000", (db) => db.query(`SELECT * FROM salons`));
    expect(salons).toHaveLength(0);
  });

  it("a user sees only salons they are a member of", async () => {
    const owner = await system.one<{ user_id: string }>(`SELECT user_id FROM memberships WHERE salon_id = $1`, [A.salonId]);
    const salons = await withUser(owner.user_id, (db) => db.query<{ id: string }>(`SELECT id FROM salons`));
    expect(salons.map((s) => s.id)).toEqual([A.salonId]);
  });

  it("tenants cannot change their own plan or subscription status", async () => {
    await expect(withTenant(A.salonId, null, (db) => db.query(`UPDATE salons SET plan_code = 'enterprise' WHERE id = app_salon_id()`)))
      .rejects.toThrow(/permission denied/);
    await expect(withTenant(A.salonId, null, (db) => db.query(`UPDATE salons SET subscription_status = 'active'`)))
      .rejects.toThrow(/permission denied/);
    await expect(withTenant(A.salonId, null, (db) => db.query(`UPDATE salons SET sms_credits = 99999`)))
      .rejects.toThrow(/permission denied/);
  });

  it("runtime role cannot read password hashes, sessions or MFA secrets", async () => {
    await expect(withTenant(A.salonId, null, (db) => db.query(`SELECT password_hash FROM users`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(A.salonId, null, (db) => db.query(`SELECT * FROM sessions`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(A.salonId, null, (db) => db.query(`SELECT mfa_secret FROM users`))).rejects.toThrow(/permission denied/);
  });

  it("rejects malformed salon ids", async () => {
    await expect(withTenant("' OR 1=1 --", null, async () => 1)).rejects.toThrow(/invalid salon id/);
  });
});
