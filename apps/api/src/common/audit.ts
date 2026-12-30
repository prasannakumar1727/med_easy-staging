import { Db, Tx } from '../database/db';
/** Writes an append-only audit event. Never pass prescription contents or secrets in meta. */
export async function audit(
  db: Db | Tx,
  e: {
    actorId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    pharmacyId?: string | null;
    meta?: Record<string, unknown>;
    requestId?: string;
  },
) {
  const sql = `INSERT INTO audit_events ("actorId", action, "entityType", "entityId", "pharmacyId", meta, "requestId") VALUES ($1,$2,$3,$4,$5,$6,$7)`;
  const p = [
    e.actorId ?? null,
    e.action,
    e.entityType,
    e.entityId ?? null,
    e.pharmacyId ?? null,
    e.meta ? JSON.stringify(e.meta) : null,
    e.requestId ?? null,
  ];
  if ('query' in db && !('pool' in db)) await (db as Tx).query(sql, p);
  else await (db as Db).q(sql, p);
}
