import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

/** Applies db/migrations/*.sql in order, once each, as the owner role. */
export async function migrate(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    await client.query("SELECT pg_advisory_lock(727274)");
    await ensureAppRole(client);
    const dir = join(process.cwd(), "db/migrations");
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue;
      const sql = readFileSync(join(dir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        console.log(`applied ${file}`);
      } catch (e) {
        await client.query("ROLLBACK");
        throw new Error(`migration ${file} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(727274)").catch(() => {});
    await client.end();
  }
}

/**
 * On managed Postgres (Render, Neon, RDS...) there is no superuser to run db/bootstrap.sql, so the
 * owner creates the non-owner runtime role itself, using the password from APP_DATABASE_URL or APP_DB_PASSWORD.
 */
async function ensureAppRole(client: Client) {
  const exists = (await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'wn_app'`)).rowCount;
  if (exists) return;
  const pw = appDbPassword();
  if (!pw) throw new Error("Role wn_app is missing. Run db/bootstrap.sql, or set APP_DB_PASSWORD so it can be created.");
  await client.query(`CREATE ROLE wn_app LOGIN NOBYPASSRLS PASSWORD ${client.escapeLiteral(pw)}`);
  console.log("created role wn_app");
}

function appDbPassword() {
  if (process.env.APP_DB_PASSWORD) return process.env.APP_DB_PASSWORD;
  const u = process.env.APP_DATABASE_URL;
  return u ? decodeURIComponent(new URL(u).password) : null;
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  migrate().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
