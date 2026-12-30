import * as argon2 from 'argon2';
import { Pool } from 'pg';
import { DEMO_ADMIN_EMAIL } from '../common/demo-admin';
import { DEMO_DATASET, demoId, resolveDemoSeedTarget } from './demo-seed-data';

/**
 * Staging only: sets every registered demo account to STAGING_DEMO_PASSWORD and, when enabled,
 * creates the read-only demo admin. Touches no medicines, pharmacies, inventory or orders.
 */
export async function syncDemoPasswords(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'staging') throw new Error('Password sync is permitted in staging only');
  const { password } = resolveDemoSeedTarget(env);
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [DEMO_DATASET]);
    const register = (key: string, type: string, id: string) =>
      client.query(
        `INSERT INTO demo_record_registry (dataset,"fixtureKey","entityType","entityId")
         VALUES ($1,$2,$3,$4) ON CONFLICT (dataset,"fixtureKey") DO NOTHING`,
        [DEMO_DATASET, key, type, id],
      );

    if (env.STAGING_DEMO_ADMIN_ENABLED === 'true') {
      const id = demoId('users', 'demo-admin');
      const clash = await client.query('SELECT 1 FROM users WHERE email=$1 AND id<>$2', [
        DEMO_ADMIN_EMAIL,
        id,
      ]);
      if (clash.rowCount) throw new Error('The demo admin email belongs to another account');
      await client.query(
        `INSERT INTO users (id,email,"fullName","passwordHash","mfaEnabled")
         VALUES ($1,$2,'DEMO Read-only Admin',$3,false) ON CONFLICT (id) DO NOTHING`,
        [id, DEMO_ADMIN_EMAIL, hash],
      );
      await register('demo-admin', 'users', id);
      const roleId = demoId('user_role_assignments', 'role-demo-admin');
      await client.query(
        `INSERT INTO user_role_assignments (id,"userId","roleId")
         SELECT $1,$2,id FROM roles WHERE name='PLATFORM_ADMIN' ON CONFLICT DO NOTHING`,
        [roleId, id],
      );
      await register('role-demo-admin', 'user_role_assignments', roleId);
    }

    const demoUsers = `SELECT "entityId" FROM demo_record_registry WHERE dataset=$1 AND "entityType"='users'`;
    const updated = await client.query(
      `UPDATE users SET "passwordHash"=$2, "failedLogins"=0, "lockedUntil"=NULL, "updatedAt"=now()
        WHERE id IN (${demoUsers})`,
      [DEMO_DATASET, hash],
    );
    await client.query(
      `UPDATE user_sessions SET "revokedAt"=now() WHERE "revokedAt" IS NULL AND "userId" IN (${demoUsers})`,
      [DEMO_DATASET],
    );
    await client.query('COMMIT');
    return updated.rowCount ?? 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  syncDemoPasswords(pool)
    .then((count) => console.log(`Demo passwords updated for ${count} accounts`))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
