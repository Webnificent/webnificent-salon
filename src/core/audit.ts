import type { Db } from "./db";

export async function audit(
  db: Db,
  e: { salonId: string | null; actorUserId?: string | null; action: string; entity?: string; entityId?: string; data?: unknown; ip?: string | null },
) {
  await db.query(
    `INSERT INTO audit_log (salon_id, actor_user_id, action, entity, entity_id, data, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [e.salonId, e.actorUserId ?? null, e.action, e.entity ?? null, e.entityId ?? null, e.data ? JSON.stringify(e.data) : null, e.ip ?? null],
  );
}
