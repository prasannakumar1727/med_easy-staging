import { Pool } from 'pg';
import { LocalStorage } from '../modules/prescriptions/storage';
import { resolveDemoSeedTarget } from './demo-seed-data';
import { migrate } from './migrate';
import { validateDemoData } from './seed-demo';

async function main() {
  const target = resolveDemoSeedTarget(process.env);
  const { connectionString } = target;
  const pool = new Pool({ connectionString });
  try {
    await migrate(pool);
    const result = await validateDemoData(
      pool,
      new LocalStorage(process.env.LOCAL_STORAGE_DIR ?? './uploads-local'),
      target,
    );
    console.log('Demo dataset validation passed:', JSON.stringify(result));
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
