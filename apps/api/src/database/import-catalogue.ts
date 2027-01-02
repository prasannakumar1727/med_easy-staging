import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { Pool } from 'pg';
import { CATALOGUE_SOURCE, CatalogueRecord, dedupeKey, parseCatalogue } from './catalogue-csv';

const DEFAULT_URL =
  'https://raw.githubusercontent.com/junioralive/Indian-Medicine-Dataset/refs/heads/main/DATA/indian_medicine_data.csv';
const BATCH = 2000;

/**
 * Upserts the reference catalogue. Writes only rows owned by this source: demo medicines,
 * pharmacy listings, inventory and prices are never touched. The dataset has no prescription
 * flag, so every imported medicine is prescription-only until a pharmacist classifies it.
 * Re-running preserves such a classification and any verified image.
 */
export async function importCatalogue(pool: Pool, records: CatalogueRecord[]) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [CATALOGUE_SOURCE]);
    const size = await client.query<{ bytes: string }>(
      'SELECT pg_database_size(current_database())::text AS bytes',
    );
    const loaded = await client.query(`SELECT 1 FROM medicines WHERE source=$1 LIMIT 1`, [
      CATALOGUE_SOURCE,
    ]);
    const limitMb = Number(process.env.CATALOGUE_MAX_DB_MB ?? 250);
    if (!loaded.rowCount && Number(size.rows[0].bytes) > limitMb * 1024 * 1024)
      throw new Error(`Database is already over ${limitMb} MB; not loading the catalogue`);
    // Anything already in the catalogue from elsewhere counts as a duplicate and is left alone.
    const existing = await client.query<{
      name: string;
      manufacturer: string | null;
      packSize: string | null;
      genericName: string | null;
    }>(
      `SELECT name, manufacturer, "packSize", "genericName" FROM medicines
        WHERE source IS DISTINCT FROM $1`,
      [CATALOGUE_SOURCE],
    );
    const taken = new Set(existing.rows.map(dedupeKey));
    const fresh = records.filter((r) => !taken.has(dedupeKey(r)));
    let written = 0;
    for (let i = 0; i < fresh.length; i += BATCH) {
      const batch = fresh.slice(i, i + BATCH);
      const result = await client.query(
        `INSERT INTO medicines (source, "sourceRef", name, manufacturer, "packSize", "genericName",
                                "medicineType", "referencePricePaise", discontinued,
                                active, "requiresRx")
         SELECT $1, t.ref, t.name, t.maker, t.pack, t.generic, t.kind, t.price,
                t.gone, NOT t.gone, true
           FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
                       $8::bigint[], $9::boolean[])
             AS t(ref, name, maker, pack, generic, kind, price, gone)
         ON CONFLICT (source, "sourceRef") WHERE source IS NOT NULL DO UPDATE SET
           name = EXCLUDED.name, manufacturer = EXCLUDED.manufacturer,
           "packSize" = EXCLUDED."packSize", "genericName" = EXCLUDED."genericName",
           "medicineType" = EXCLUDED."medicineType",
           "referencePricePaise" = EXCLUDED."referencePricePaise",
           discontinued = EXCLUDED.discontinued,
           active = medicines.active AND NOT EXCLUDED.discontinued
         WHERE (medicines.name, medicines.manufacturer, medicines."packSize", medicines."genericName",
                medicines."referencePricePaise", medicines.discontinued)
           IS DISTINCT FROM
               (EXCLUDED.name, EXCLUDED.manufacturer, EXCLUDED."packSize", EXCLUDED."genericName",
                EXCLUDED."referencePricePaise", EXCLUDED.discontinued)`,
        [
          CATALOGUE_SOURCE,
          batch.map((r) => r.sourceRef),
          batch.map((r) => r.name),
          batch.map((r) => r.manufacturer),
          batch.map((r) => r.packSize),
          batch.map((r) => r.genericName),
          batch.map((r) => r.medicineType),
          batch.map((r) => r.referencePricePaise),
          batch.map((r) => r.discontinued),
        ],
      );
      written += result.rowCount ?? 0;
      // Each batch commits on its own. Checkpointing lets PostgreSQL recycle its write-ahead log
      // on small volumes; it needs elevated rights, so failure here is harmless.
      if (result.rowCount && (i / BATCH) % 20 === 19)
        await client.query('CHECKPOINT').catch(() => undefined);
    }
    await client.query('ANALYZE medicines');
    return { written, skippedAsExisting: records.length - fresh.length };
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', [CATALOGUE_SOURCE]);
    client.release();
  }
}

async function main() {
  const source = process.env.CATALOGUE_CSV ?? DEFAULT_URL;
  let text: string;
  if (/^https:\/\//.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Catalogue download failed with HTTP ${res.status}`);
    text = await res.text();
  } else text = await readFile(source, 'utf8');
  console.log('catalogue sha256', createHash('sha256').update(text).digest('hex'));
  const parsed = parseCatalogue(text);
  // A badly broken or truncated file must not be loaded.
  if (parsed.records.length < 1 || parsed.invalid > parsed.total * 0.02)
    throw new Error(`Catalogue rejected: ${parsed.invalid} of ${parsed.total} rows are invalid`);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const done = await importCatalogue(pool, parsed.records);
    console.log(
      `catalogue rows=${parsed.total} unique=${parsed.records.length} invalid=${parsed.invalid} ` +
        `duplicates=${parsed.duplicates} discontinued=${parsed.discontinued} ` +
        `written=${done.written} alreadyPresent=${done.skippedAsExisting}`,
    );
  } finally {
    await pool.end();
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
