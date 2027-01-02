/** Parsing, validation and de-duplication for the external medicine dataset. No database access. */

export const CATALOGUE_SOURCE = 'imd' // junioralive/Indian-Medicine-Dataset (MIT);

export interface CatalogueRecord {
  sourceRef: string;
  name: string;
  manufacturer: string;
  packSize: string | null;
  genericName: string | null;
  medicineType: string | null;
  referencePricePaise: string | null;
  discontinued: boolean;
}

/** RFC 4180 parser: quoted fields, doubled quotes and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

const clean = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();

export const dedupeKey = (r: {
  name: string;
  manufacturer: string | null;
  packSize: string | null;
  genericName: string | null;
}) =>
  [r.name, r.manufacturer, r.packSize, r.genericName]
    .map((v) => clean(v ?? '').toLowerCase())
    .join('|');

export interface CatalogueParseResult {
  records: CatalogueRecord[];
  total: number;
  invalid: number;
  duplicates: number;
  discontinued: number;
}

const REQUIRED = [
  'id',
  'name',
  'price(₹)',
  'Is_discontinued',
  'manufacturer_name',
  'type',
  'pack_size_label',
  'short_composition1',
  'short_composition2',
];

export function parseCatalogue(text: string): CatalogueParseResult {
  const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''));
  const col = new Map((header ?? []).map((h, i) => [h.trim(), i]));
  const missing = REQUIRED.filter((h) => !col.has(h));
  if (missing.length) throw new Error(`Catalogue file is missing columns: ${missing.join(', ')}`);
  const at = (r: string[], h: string) => clean(r[col.get(h) as number]);

  const seen = new Map<string, CatalogueRecord>();
  const ids = new Set<string>();
  let invalid = 0;
  let duplicates = 0;
  for (const r of rows) {
    const id = at(r, 'id');
    const name = at(r, 'name');
    const manufacturer = at(r, 'manufacturer_name');
    const flag = at(r, 'Is_discontinued').toUpperCase();
    const price = at(r, 'price(₹)');
    const priceOk = price === '' || (/^\d{1,7}(\.\d+)?$/.test(price) && Number(price) >= 0);
    if (
      r.length !== header.length ||
      !/^\d+$/.test(id) ||
      ids.has(id) ||
      name.length < 2 ||
      name.length > 200 ||
      !manufacturer ||
      !['TRUE', 'FALSE'].includes(flag) ||
      !priceOk
    ) {
      invalid++;
      continue;
    }
    ids.add(id);
    const parts = [at(r, 'short_composition1'), at(r, 'short_composition2')].filter(Boolean);
    const composition = parts.join(' + ') || null;
    const paise = Math.round(Number(price) * 100);
    const record: CatalogueRecord = {
      sourceRef: id,
      name,
      manufacturer,
      packSize: at(r, 'pack_size_label') || null,
      genericName: composition,
      medicineType: at(r, 'type') || null,
      referencePricePaise: paise > 0 ? String(paise) : null,
      discontinued: flag === 'TRUE',
    };
    const key = dedupeKey(record);
    const previous = seen.get(key);
    if (previous) {
      duplicates++;
      // A product still on sale wins over a discontinued copy of itself.
      if (previous.discontinued && !record.discontinued) seen.set(key, record);
    } else seen.set(key, record);
  }
  const records = [...seen.values()];
  return {
    records,
    total: rows.length,
    invalid,
    duplicates,
    discontinued: records.filter((r) => r.discontinued).length,
  };
}
