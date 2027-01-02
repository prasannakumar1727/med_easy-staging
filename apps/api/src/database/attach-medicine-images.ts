import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { Pool } from 'pg';
import { z } from 'zod';
import { CATALOGUE_SOURCE } from './catalogue-csv';

const LICENCES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'MANUFACTURER-PERMISSION', 'OWN-PHOTOGRAPH'];

/** One reviewed photo of one exact product (brand, strength and pack). */
export const imageManifestSchema = z.array(
  z.object({
    sourceRef: z.string().regex(/^\d+$/),
    expectedName: z.string().min(2),
    file: z.string().regex(/^[a-z0-9][a-z0-9_-]*\.(jpg|png|webp)$/),
    sourceUrl: z.string().url(),
    license: z.enum(LICENCES as [string, ...string[]]),
    attribution: z.string().min(2).max(200),
    verifiedBy: z.string().min(2).max(120),
  }),
);

export async function attachImages(pool: Pool, manifest: unknown, imageDir: string) {
  const entries = imageManifestSchema.parse(manifest);
  let attached = 0;
  const refused: string[] = [];
  for (const e of entries) {
    if (!existsSync(join(imageDir, e.file))) {
      refused.push(`${e.sourceRef}: file ${e.file} not found`);
      continue;
    }
    // The product name must match exactly, so a wrong row number cannot mislabel a medicine.
    const result = await pool.query(
      `UPDATE medicines SET "imagePath"=$4, "imageSourceUrl"=$5, "imageLicense"=$6,
              "imageAttribution"=$7, "imageVerifiedBy"=$8
        WHERE source=$1 AND "sourceRef"=$2 AND name=$3`,
      [
        CATALOGUE_SOURCE,
        e.sourceRef,
        e.expectedName,
        `/medicine-images/${e.file}`,
        e.sourceUrl,
        e.license,
        e.attribution,
        e.verifiedBy,
      ],
    );
    if (result.rowCount) attached++;
    else refused.push(`${e.sourceRef}: no catalogue product named "${e.expectedName}"`);
  }
  return { attached, refused };
}

if (require.main === module) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const imageDir = join(__dirname, '..', '..', '..', 'web', 'public', 'medicine-images');
  readFile(join(imageDir, 'manifest.json'), 'utf8')
    .then((raw) => attachImages(pool, JSON.parse(raw), imageDir))
    .then(({ attached, refused }) => {
      console.log(`images attached=${attached} refused=${refused.length}`);
      refused.forEach((r) => console.log(r));
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
