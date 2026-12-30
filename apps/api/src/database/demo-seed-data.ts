import { createHash } from 'crypto';

export const DEMO_DATASET = 'medeasy-demo-v1';
export const DEMO_PASSWORD = 'DemoOnly-Reset-Me-2026!';
export const DEMO_ADMIN_TOTP_SECRET = '3132333435363738393031323334353637383930';

export function assertDemoSeedEnvironment(
  nodeEnv: string | undefined,
  demoDatabaseUrl: string | undefined,
  applicationDatabaseUrl?: string,
) {
  if (nodeEnv !== 'development' && nodeEnv !== 'test')
    throw new Error('Demo seeding is permitted only when NODE_ENV is development or test');
  if (!demoDatabaseUrl)
    throw new Error('DEMO_DATABASE_URL must point to an isolated demo database');
  let target: URL;
  try {
    target = new URL(demoDatabaseUrl);
  } catch {
    throw new Error('DEMO_DATABASE_URL must be a valid PostgreSQL URL');
  }
  if (target.protocol !== 'postgres:' && target.protocol !== 'postgresql:')
    throw new Error('DEMO_DATABASE_URL must be a valid PostgreSQL URL');
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(host))
    throw new Error('Demo database host must be local');
  const databaseName = decodeURIComponent(target.pathname.slice(1));
  if (!/(^|_)demo$/.test(databaseName))
    throw new Error('DEMO_DATABASE_URL database name must end with _demo');
  if (applicationDatabaseUrl) {
    try {
      const applicationDatabaseName = decodeURIComponent(
        new URL(applicationDatabaseUrl).pathname.slice(1),
      );
      if (applicationDatabaseName === databaseName)
        throw new Error('DEMO_DATABASE_URL must not target the application database');
    } catch (error) {
      if (error instanceof Error && error.message.includes('must not target')) throw error;
      throw new Error('DATABASE_URL must be a valid PostgreSQL URL when provided');
    }
  }
  return demoDatabaseUrl;
}

export const STAGING_SEED_CONFIRMATION = 'isolated-synthetic-staging';

/**
 * Resolves where and how the demo dataset may be seeded. Development/test keeps the local-only
 * rules above. Staging is an explicit opt-in with private credentials and no prescription files.
 * Production is always refused. Reset deliberately does not use this and stays local-only.
 */
export function resolveDemoSeedTarget(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== 'staging')
    return {
      connectionString: assertDemoSeedEnvironment(
        env.NODE_ENV,
        env.DEMO_DATABASE_URL,
        env.DATABASE_URL,
      ),
      password: DEMO_PASSWORD,
      adminTotpSecret: DEMO_ADMIN_TOTP_SECRET,
      includeDocuments: true,
    };

  if (env.ALLOW_STAGING_DEMO_SEED !== STAGING_SEED_CONFIRMATION)
    throw new Error(
      `Staging demo seeding requires ALLOW_STAGING_DEMO_SEED=${STAGING_SEED_CONFIRMATION}`,
    );
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required for staging demo seeding');
  const password = env.STAGING_DEMO_PASSWORD ?? '';
  if (password.length < 14 || password.length > 128 || password === DEMO_PASSWORD)
    throw new Error('STAGING_DEMO_PASSWORD must be a private value of 14 to 128 characters');
  const adminTotpSecret = env.STAGING_DEMO_ADMIN_TOTP_SECRET ?? '';
  if (!/^(?:[0-9a-fA-F]{2}){20,64}$/.test(adminTotpSecret) || adminTotpSecret === DEMO_ADMIN_TOTP_SECRET)
    throw new Error('STAGING_DEMO_ADMIN_TOTP_SECRET must be a private hex value of at least 40 characters');
  return {
    connectionString: env.DATABASE_URL,
    password,
    adminTotpSecret,
    includeDocuments: false,
  };
}

export function demoId(entityType: string, fixtureKey: string): string {
  const hash = createHash('sha256').update(`${DEMO_DATASET}:${entityType}:${fixtureKey}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const DEMO_PHARMACIES = [
  {
    key: 'pharmacy-01',
    name: 'DEMO Pharmacy 01 (SIMULATED ACTIVE)',
    pincode: '000001',
    status: 'VERIFIED',
  },
  {
    key: 'pharmacy-02',
    name: 'DEMO Pharmacy 02 (SIMULATED ACTIVE)',
    pincode: '000002',
    status: 'VERIFIED',
  },
  {
    key: 'pharmacy-03',
    name: 'DEMO Pharmacy 03 (SIMULATED ACTIVE)',
    pincode: '000003',
    status: 'VERIFIED',
  },
  {
    key: 'pharmacy-04',
    name: 'DEMO Pharmacy 04 (PENDING REVIEW)',
    pincode: '000004',
    status: 'PENDING',
  },
] as const;

export const DEMO_CUSTOMERS = Array.from({ length: 10 }, (_, index) => ({
  key: `customer-${String(index + 1).padStart(2, '0')}`,
  email: `customer${String(index + 1).padStart(2, '0')}@demo.medeasy.test`,
  name: `DEMO Customer ${String(index + 1).padStart(2, '0')}`,
}));

export const DEMO_STAFF = DEMO_PHARMACIES.flatMap((pharmacy, index) => [
  {
    key: `owner-${String(index + 1).padStart(2, '0')}`,
    email: `owner${String(index + 1).padStart(2, '0')}@demo.medeasy.test`,
    name: `DEMO Pharmacy Owner ${String(index + 1).padStart(2, '0')}`,
    role: 'PHARMACY_OWNER',
    pharmacyIndex: index,
  },
  {
    key: `pharmacist-${String(index + 1).padStart(2, '0')}`,
    email: `pharmacist${String(index + 1).padStart(2, '0')}@demo.medeasy.test`,
    name: `DEMO Pharmacist ${String(index + 1).padStart(2, '0')}`,
    role: 'PHARMACIST',
    pharmacyIndex: index,
  },
  {
    key: `inventory-${String(index + 1).padStart(2, '0')}`,
    email: `inventory${String(index + 1).padStart(2, '0')}@demo.medeasy.test`,
    name: `DEMO Inventory Staff ${String(index + 1).padStart(2, '0')}`,
    role: 'INVENTORY_STAFF',
    pharmacyIndex: index,
  },
]);

export const DEMO_DELIVERY_PARTNERS = Array.from({ length: 3 }, (_, index) => ({
  key: `delivery-${String(index + 1).padStart(2, '0')}`,
  email: `delivery${String(index + 1).padStart(2, '0')}@demo.medeasy.test`,
  name: `DEMO Delivery Partner ${String(index + 1).padStart(2, '0')}`,
}));

export const DEMO_ADMIN = {
  key: 'admin',
  email: 'admin@demo.medeasy.test',
  name: 'DEMO Platform Admin',
  role: 'PLATFORM_ADMIN',
};

const categories = [
  'DEMO Synthetic Wellness',
  'DEMO Synthetic Daily Care',
  'DEMO Synthetic Home Health',
  'DEMO Synthetic Nutrition',
  'DEMO Synthetic Prescription Review',
];

export const DEMO_CATEGORIES = categories.map((name, index) => ({
  key: `category-${String(index + 1).padStart(2, '0')}`,
  name,
}));

const DEMO_MEDICINE_CATALOGUE = [
  ['Paracetamol 500 mg', 'Paracetamol'],
  ['Paracetamol 650 mg', 'Paracetamol'],
  ['Cetirizine 10 mg', 'Cetirizine'],
  ['Levocetirizine 5 mg', 'Levocetirizine'],
  ['Omeprazole 20 mg', 'Omeprazole'],
  ['Pantoprazole 40 mg', 'Pantoprazole'],
  ['Vitamin D3 1000 IU', 'Cholecalciferol'],
  ['Amoxicillin 500 mg', 'Amoxicillin'],
  ['Vitamin C 500 mg', 'Ascorbic acid'],
  ['Oral rehydration salts', 'Oral rehydration salts'],
  ['Zinc 20 mg', 'Zinc'],
  ['Calcium + Vitamin D3', 'Calcium and cholecalciferol'],
  ['Daily multivitamin', 'Multivitamin'],
  ['Vitamin B-complex', 'B-complex vitamins'],
  ['Iron + folic acid', 'Ferrous salt and folic acid'],
  ['Metformin 500 mg', 'Metformin'],
  ['Amlodipine 5 mg', 'Amlodipine'],
  ['Throat lozenges', 'Menthol lozenges'],
  ['Antacid chewable tablets', 'Antacid combination'],
  ['Saline nasal spray', 'Sodium chloride'],
  ['Ibuprofen 200 mg', 'Ibuprofen'],
  ['Diclofenac pain relief gel', 'Diclofenac diethylamine'],
  ['Antiseptic solution', 'Chlorhexidine gluconate'],
  ['Azithromycin 500 mg', 'Azithromycin'],
  ['Hydrocortisone 1% cream', 'Hydrocortisone'],
  ['Clotrimazole 1% cream', 'Clotrimazole'],
  ['ORS electrolyte powder', 'Oral rehydration salts'],
  ['Losartan 50 mg', 'Losartan'],
  ['Digital thermometer', 'Digital thermometer'],
  ['Blood pressure monitor', 'Blood pressure monitor'],
  ['Glucose test strips', 'Glucose test strips'],
  ['Atorvastatin 10 mg', 'Atorvastatin'],
  ['Lubricating eye drops', 'Carboxymethylcellulose sodium'],
  ['Paracetamol oral suspension', 'Paracetamol'],
  ['Simethicone 125 mg', 'Simethicone'],
  ['Antifungal dusting powder', 'Clotrimazole'],
  ['Povidone-iodine ointment', 'Povidone-iodine'],
  ['Loratadine 10 mg', 'Loratadine'],
  ['Miconazole 2% cream', 'Miconazole'],
  ['Clarithromycin 250 mg', 'Clarithromycin'],
  ['Gauze dressing pads', 'Sterile gauze dressing'],
  ['Adhesive bandage strips', 'Adhesive wound dressing'],
  ['Hand sanitiser gel', 'Alcohol-based hand sanitiser'],
  ['Protein nutrition powder', 'Protein supplement'],
  ['Electrolyte drink powder', 'Electrolyte salts'],
  ['Magnesium supplement', 'Magnesium'],
  ['Vitamin B12 500 mcg', 'Methylcobalamin'],
  ['Montelukast 10 mg', 'Montelukast'],
  ['Instant cold pack', 'Instant cold pack'],
  ['Saline wound wash', 'Sodium chloride solution'],
] as const;

export const DEMO_MEDICINES = Array.from({ length: 50 }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  const category = index % DEMO_CATEGORIES.length;
  const requiresRx = index % 8 === 7;
  const [name, genericName] = DEMO_MEDICINE_CATALOGUE[index];
  return {
    key: `medicine-${number}`,
    name,
    genericName,
    manufacturer: `DEMO Fictional Manufacturer ${String((index % 10) + 1).padStart(2, '0')}`,
    packSize: `${(index % 4) + 1} demo units`,
    categoryIndex: category,
    requiresRx,
    scheduleNote: requiresRx ? 'Synthetic review workflow only; not a real medicine' : null,
    chronic: !requiresRx && index % 5 === 0,
  };
});

export const DEMO_ORDERS = [
  { status: 'PENDING_PAYMENT', paymentStatus: 'PENDING', rx: false },
  { status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', rx: false },
  { status: 'AWAITING_PRESCRIPTION_REVIEW', paymentStatus: 'UNPAID', rx: 'PENDING' },
  { status: 'AWAITING_PRESCRIPTION_REVIEW', paymentStatus: 'UNPAID', rx: 'PENDING' },
  { status: 'CANCELLED', paymentStatus: 'UNPAID', rx: 'REJECTED' },
  { status: 'AWAITING_PHARMACY', paymentStatus: 'PAID', rx: 'APPROVED' },
  { status: 'AWAITING_PHARMACY', paymentStatus: 'PAID', rx: false },
  { status: 'ACCEPTED', paymentStatus: 'PAID', rx: false },
  { status: 'ACCEPTED', paymentStatus: 'PAID', rx: 'APPROVED' },
  { status: 'ACCEPTED', paymentStatus: 'PAID', rx: false },
  { status: 'PREPARING', paymentStatus: 'PAID', rx: false },
  { status: 'PREPARING', paymentStatus: 'PAID', rx: false },
  { status: 'READY_FOR_DISPATCH', paymentStatus: 'PAID', rx: false },
  { status: 'OUT_FOR_DELIVERY', paymentStatus: 'PAID', rx: false },
  { status: 'DELIVERED', paymentStatus: 'PAID', rx: false },
  { status: 'DELIVERED', paymentStatus: 'PAID', rx: 'APPROVED' },
  { status: 'DELIVERED', paymentStatus: 'PAID', rx: false },
  { status: 'REJECTED', paymentStatus: 'UNPAID', rx: false },
  { status: 'FAILED', paymentStatus: 'FAILED', rx: false },
  { status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', rx: false },
] as const;

export function buildSyntheticPrescriptionPdf(sequence: number): Buffer {
  const label = String(sequence).padStart(2, '0');
  const lines = [
    'DEMO SYNTHETIC DOCUMENT',
    'NOT A PRESCRIPTION - NOT FOR CLINICAL USE',
    `Fictional workflow sample ${label}`,
    'Contains no real patient, medicine, dose, or treatment information.',
  ];
  const commands = [
    'BT',
    '/F1 14 Tf',
    '54 740 Td',
    ...lines.flatMap((line, index) => [
      ...(index ? ['0 -28 Td'] : []),
      `(${line.replace(/[\\()]/g, '\\$&')}) Tj`,
    ]),
    'ET',
  ].join('\n');
  const stream = Buffer.from(commands, 'ascii');
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 'ascii'),
    Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      'ascii',
    ),
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, 'ascii'),
      stream,
      Buffer.from('\nendstream', 'ascii'),
    ]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 'ascii'),
  ];
  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let position = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(position);
    const chunk = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`, 'ascii'),
      object,
      Buffer.from('\nendobj\n', 'ascii'),
    ]);
    chunks.push(chunk);
    position += chunk.length;
  });
  const xrefOffset = position;
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(chunks);
}
