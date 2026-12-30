import { unlink } from 'fs/promises';
import { join, resolve, sep } from 'path';
import { Pool } from 'pg';
import { assertDemoSeedEnvironment, DEMO_DATASET } from './demo-seed-data';
import { migrate } from './migrate';

const DELETE_ORDER: [string, string][] = [
  ['refill_reminders', 'refill_reminders'],
  ['refill_events', 'refill_events'],
  ['chronic_refill_items', 'chronic_refill_items'],
  ['chronic_refill_plans', 'chronic_refill_plans'],
  ['deliveries', 'deliveries'],
  ['order_status_events', 'order_status_events'],
  ['order_items', 'order_items'],
  ['order_addresses', 'order_addresses'],
  ['fulfilment_orders', 'fulfilment_orders'],
  ['orders', 'orders'],
  ['prescription_reviews', 'prescription_reviews'],
  ['prescription_documents', 'prescription_documents'],
  ['prescriptions', 'prescriptions'],
  ['stock_movements', 'stock_movements'],
  ['inventory_batches', 'inventory_batches'],
  ['pharmacy_listings', 'pharmacy_listings'],
  ['customer_cart_items', 'customer_cart_items'],
  ['customer_carts', 'customer_carts'],
  ['user_consents', 'user_consents'],
  ['addresses', 'addresses'],
  ['pharmacy_memberships', 'pharmacy_memberships'],
  ['pharmacist_credentials', 'pharmacist_credentials'],
  ['pharmacy_licenses', 'pharmacy_licenses'],
  ['user_role_assignments', 'user_role_assignments'],
  ['medicines', 'medicines'],
  ['medicine_categories', 'medicine_categories'],
  ['pharmacies', 'pharmacies'],
  ['users', 'users'],
];

export async function resetDemoData(pool: Pool, storageRoot: string) {
  assertDemoSeedEnvironment(
    process.env.NODE_ENV,
    process.env.DEMO_DATABASE_URL,
    process.env.DATABASE_URL,
  );
  await migrate(pool);
  const client = await pool.connect();
  let storageKeys: string[] = [];
  let removedRecords = 0;
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [DEMO_DATASET]);
    await client.query('BEGIN');
    removedRecords = Number(
      (
        await client.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM demo_record_registry WHERE dataset=$1`,
          [DEMO_DATASET],
        )
      ).rows[0].count,
    );
    storageKeys = (
      await client.query<{ storageKey: string }>(
        `SELECT d."storageKey"
           FROM prescription_documents d
           JOIN demo_record_registry r ON r."entityType"='prescription_documents' AND r."entityId"=d.id
          WHERE r.dataset=$1`,
        [DEMO_DATASET],
      )
    ).rows.map((entry) => entry.storageKey);
    for (const [table, entityType] of DELETE_ORDER) {
      await client.query(
        `DELETE FROM "${table}"
          WHERE id IN (SELECT "entityId" FROM demo_record_registry WHERE dataset=$1 AND "entityType"=$2)`,
        [DEMO_DATASET, entityType],
      );
    }
    await client.query('DELETE FROM demo_record_registry WHERE dataset=$1', [DEMO_DATASET]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', [DEMO_DATASET]);
    client.release();
  }
  const root = resolve(storageRoot);
  for (const key of storageKeys) {
    if (!/^private\/demo-fixtures\/[0-9a-f-]+\.pdf$/.test(key))
      throw new Error('Refusing to remove a storage path outside demo fixtures');
    const file = resolve(join(root, key));
    if (!file.startsWith(`${root}${sep}`)) throw new Error('Refusing unsafe demo document path');
    try {
      await unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return { removedRecords, removedDocuments: storageKeys.length };
}

async function main() {
  const connectionString = assertDemoSeedEnvironment(
    process.env.NODE_ENV,
    process.env.DEMO_DATABASE_URL,
    process.env.DATABASE_URL,
  );
  const pool = new Pool({ connectionString });
  try {
    const result = await resetDemoData(pool, process.env.LOCAL_STORAGE_DIR ?? './uploads-local');
    console.log('Removed only demo-registry records:', JSON.stringify(result));
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
