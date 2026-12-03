import pg, { Pool, type PoolClient } from "pg";

// DATE stays a plain "YYYY-MM-DD" string; COUNT(*)/bigint become numbers.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));

/**
 * Two connection pools:
 *  - app:    role wn_app, subject to row-level security. ALL tenant request handling uses this
 *            through withTenant(), which pins the salon id for the transaction.
 *  - system: owner role, bypasses RLS. Only for auth, platform admin, webhooks and the worker.
 */
type Pools = { app: Pool; system: Pool };
const g = globalThis as unknown as { __wnPools?: Pools };

/** APP_DATABASE_URL, or DATABASE_URL with the wn_app role and APP_DB_PASSWORD swapped in (managed hosting). */
export function appDatabaseUrl() {
  if (process.env.APP_DATABASE_URL) return process.env.APP_DATABASE_URL;
  const owner = process.env.DATABASE_URL, pw = process.env.APP_DB_PASSWORD;
  if (!owner || !pw) return undefined;
  const u = new URL(owner);
  u.username = "wn_app";
  u.password = pw;
  return u.toString();
}

function pools(): Pools {
  if (!g.__wnPools) {
    const app = appDatabaseUrl();
    const system = process.env.DATABASE_URL;
    if (!app || !system) throw new Error("APP_DATABASE_URL and DATABASE_URL must be set");
    g.__wnPools = {
      app: new Pool({ connectionString: app, max: Number(process.env.DB_POOL_SIZE ?? 10) }),
      system: new Pool({ connectionString: system, max: 5 }),
    };
  }
  return g.__wnPools;
}

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T>;
  maybe<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
}

function wrap(c: PoolClient | Pool): Db {
  return {
    async query(sql, params) {
      return (await c.query(sql, params as unknown[])).rows;
    },
    async one(sql, params) {
      const rows = (await c.query(sql, params as unknown[])).rows;
      if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}`);
      return rows[0];
    },
    async maybe(sql, params) {
      return (await c.query(sql, params as unknown[])).rows[0] ?? null;
    },
  } as Db;
}

async function tx<T>(pool: Pool, settings: Record<string, string>, fn: (db: Db) => Promise<T>, readOnly = false): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
    for (const [k, v] of Object.entries(settings)) {
      await client.query("SELECT set_config($1, $2, true)", [k, v]);
    }
    const result = await fn(wrap(client));
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Run fn in a transaction whose every query is confined (by Postgres RLS) to one salon. */
export async function withTenant<T>(salonId: string, userId: string | null, fn: (db: Db) => Promise<T>, opts?: { readOnly?: boolean }): Promise<T> {
  if (!UUID.test(salonId)) throw new Error("withTenant: invalid salon id");
  return tx(pools().app, { "app.salon_id": salonId, "app.user_id": userId ?? "" }, fn, opts?.readOnly);
}

/** RLS-confined transaction scoped only to a user (lists that user's own memberships). */
export function withUser<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  return tx(pools().app, { "app.salon_id": "", "app.user_id": userId }, fn);
}

/** Platform-level access that bypasses RLS. Never pass tenant-supplied ids here unchecked. */
export const system: Db = {
  query: (s, p) => wrap(pools().system).query(s, p),
  one: (s, p) => wrap(pools().system).one(s, p),
  maybe: (s, p) => wrap(pools().system).maybe(s, p),
} as Db;

export function systemTx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return tx(pools().system, {}, fn);
}

export async function closePools() {
  if (g.__wnPools) {
    await Promise.all([g.__wnPools.app.end(), g.__wnPools.system.end()]);
    g.__wnPools = undefined;
  }
}

export function isUniqueViolation(e: unknown, constraint?: string) {
  const err = e as { code?: string; constraint?: string };
  return err?.code === "23505" && (!constraint || err.constraint === constraint);
}
export function isExclusionViolation(e: unknown) {
  return (e as { code?: string })?.code === "23P01";
}
