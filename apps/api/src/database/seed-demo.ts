import * as argon2 from 'argon2';
import { createHash } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES } from '@med-easy/shared';
import { LocalStorage } from '../modules/prescriptions/storage';
import { migrate } from './migrate';
import {
  assertDemoSeedEnvironment,
  buildSyntheticPrescriptionPdf,
  DEMO_ADMIN,
  DEMO_ADMIN_TOTP_SECRET,
  DEMO_CATEGORIES,
  DEMO_CUSTOMERS,
  DEMO_DATASET,
  DEMO_DELIVERY_PARTNERS,
  DEMO_MEDICINES,
  DEMO_ORDERS,
  DEMO_PASSWORD,
  DEMO_PHARMACIES,
  DEMO_STAFF,
  demoId,
} from './demo-seed-data';

type DemoRow = {
  entityType: string;
  fixtureKey: string;
  table: string;
  columns: string[];
  values: unknown[];
};

async function persistDemoRow(client: PoolClient, row: DemoRow): Promise<string> {
  const invalidColumns = row.columns.filter((column) => !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(column));
  if (!/^[a-z][a-z0-9_]*$/.test(row.table) || invalidColumns.length)
    throw new Error(
      `Invalid internal demo fixture schema name: table=${row.table}, columns=${invalidColumns.join(',')}`,
    );
  const id = demoId(row.entityType, row.fixtureKey);
  const registered = await client.query<{ entityId: string }>(
    `SELECT "entityId" FROM demo_record_registry
      WHERE dataset=$1 AND "fixtureKey"=$2 FOR UPDATE`,
    [DEMO_DATASET, row.fixtureKey],
  );
  if (registered.rows[0] && registered.rows[0].entityId !== id)
    throw new Error(`Demo fixture identity mismatch: ${row.fixtureKey}`);
  if (!registered.rows[0]) {
    const collision = await client.query(`SELECT 1 FROM "${row.table}" WHERE id=$1`, [id]);
    if (collision.rowCount)
      throw new Error(`Refusing to overwrite an unregistered ${row.entityType} row`);
  }
  const columns = ['id', ...row.columns];
  const values = [id, ...row.values];
  const quotedColumns = columns.map((column) => `"${column}"`).join(',');
  const placeholders = values.map((_, index) => `$${index + 1}`).join(',');
  const updates = row.columns.map((column) => `"${column}"=EXCLUDED."${column}"`).join(',');
  const conflictAction =
    row.table === 'order_addresses' ? 'DO NOTHING' : `DO UPDATE SET ${updates}`;
  await client.query(
    `INSERT INTO "${row.table}" (${quotedColumns}) VALUES (${placeholders})
     ON CONFLICT (id) ${conflictAction}`,
    values,
  );
  await client.query(
    `INSERT INTO demo_record_registry (dataset,"fixtureKey","entityType","entityId")
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (dataset,"fixtureKey") DO NOTHING`,
    [DEMO_DATASET, row.fixtureKey, row.entityType, id],
  );
  return id;
}

function row(
  entityType: string,
  fixtureKey: string,
  table: string,
  columns: string[],
  values: unknown[],
): DemoRow {
  return { entityType, fixtureKey, table, columns, values };
}

const DEMO_BUSINESS_TABLES = [
  'users',
  'user_role_assignments',
  'addresses',
  'user_consents',
  'pharmacies',
  'pharmacy_memberships',
  'pharmacy_licenses',
  'pharmacist_credentials',
  'medicine_categories',
  'medicines',
  'pharmacy_listings',
  'inventory_batches',
  'stock_movements',
  'prescriptions',
  'prescription_documents',
  'prescription_reviews',
  'orders',
  'order_addresses',
  'fulfilment_orders',
  'order_items',
  'order_status_events',
  'deliveries',
  'chronic_refill_plans',
  'chronic_refill_items',
  'refill_reminders',
  'refill_events',
  'customer_carts',
  'customer_cart_items',
] as const;

async function assertDatabaseContainsOnlyThisDemo(client: PoolClient) {
  for (const table of DEMO_BUSINESS_TABLES) {
    const untagged = await client.query(
      `SELECT 1 FROM "${table}" entity
        WHERE NOT EXISTS (
          SELECT 1 FROM demo_record_registry registry
           WHERE registry.dataset=$1 AND registry."entityType"=$2 AND registry."entityId"=entity.id
        )
        LIMIT 1`,
      [DEMO_DATASET, table],
    );
    if (untagged.rowCount)
      throw new Error(
        `Refusing to seed: ${table} contains records not tagged as this demo dataset. Use a new isolated _demo database.`,
      );
  }
}

const dateDaysFromNow = (days: number, now: Date) => {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
};
const sqlDate = (date: Date) => date.toISOString().slice(0, 10);

async function seedRoles(client: PoolClient) {
  for (const role of ROLES)
    await client.query('INSERT INTO roles(name) VALUES ($1) ON CONFLICT DO NOTHING', [role]);
  for (const permission of PERMISSIONS)
    await client.query('INSERT INTO permissions(name) VALUES ($1) ON CONFLICT DO NOTHING', [
      permission,
    ]);
  for (const role of ROLES)
    for (const permission of ROLE_PERMISSIONS[role])
      await client.query(
        `INSERT INTO role_permissions("roleId","permissionId")
         SELECT r.id,p.id FROM roles r,permissions p
          WHERE r.name=$1 AND p.name=$2
         ON CONFLICT DO NOTHING`,
        [role, permission],
      );
}

export async function seedDemoData(pool: Pool, storage: LocalStorage, now = new Date()) {
  assertDemoSeedEnvironment(
    process.env.NODE_ENV,
    process.env.DEMO_DATABASE_URL,
    process.env.DATABASE_URL,
  );
  await migrate(pool);
  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
  const pharmacyIds = DEMO_PHARMACIES.map((pharmacy) => demoId('pharmacies', pharmacy.key));
  const customerIds = DEMO_CUSTOMERS.map((customer) => demoId('users', customer.key));
  const deliveryIds = DEMO_DELIVERY_PARTNERS.map((partner) => demoId('users', partner.key));
  const adminId = demoId('users', DEMO_ADMIN.key);
  const pharmacistIds = DEMO_STAFF.filter((staff) => staff.role === 'PHARMACIST').map((staff) =>
    demoId('users', staff.key),
  );
  const pendingDocuments: { key: string; data: Buffer }[] = [];

  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [DEMO_DATASET]);
    await client.query('BEGIN');
    await assertDatabaseContainsOnlyThisDemo(client);
    await seedRoles(client);

    for (const pharmacy of DEMO_PHARMACIES) {
      const id = await persistDemoRow(
        client,
        row(
          'pharmacies',
          pharmacy.key,
          'pharmacies',
          [
            'name',
            'city',
            'pincode',
            'servicePincodes',
            'verificationStatus',
            'ownerPhone',
            'whatsappEnabled',
          ],
          [
            pharmacy.name,
            'DEMO City',
            pharmacy.pincode,
            [pharmacy.pincode, '000010'],
            pharmacy.status,
            null,
            false,
          ],
        ),
      );
      if (id !== pharmacyIds[DEMO_PHARMACIES.indexOf(pharmacy)])
        throw new Error(`Unexpected demo pharmacy identity: ${pharmacy.key}`);
      if (pharmacy.status === 'PENDING') {
        await persistDemoRow(
          client,
          row(
            'pharmacy_licenses',
            `${pharmacy.key}-synthetic-license`,
            'pharmacy_licenses',
            ['pharmacyId', 'licenseNumber', 'authority', 'validUntil', 'verified'],
            [
              id,
              `DEMO-NOT-A-REAL-LICENSE-${pharmacy.key.slice(-2)}`,
              'DEMO ONLY - NO LICENSING AUTHORITY',
              null,
              false,
            ],
          ),
        );
      }
    }

    const users = [
      ...DEMO_CUSTOMERS.map((customer) => ({
        key: customer.key,
        email: customer.email,
        name: customer.name,
        role: 'CUSTOMER',
        pharmacyIndex: null as number | null,
        admin: false,
        pharmacist: false,
      })),
      ...DEMO_STAFF.map((staff) => ({
        ...staff,
        pharmacyIndex: staff.pharmacyIndex,
        admin: false,
        pharmacist: staff.role === 'PHARMACIST',
      })),
      ...DEMO_DELIVERY_PARTNERS.map((partner) => ({
        ...partner,
        role: 'DELIVERY_PARTNER',
        pharmacyIndex: null as number | null,
        admin: false,
        pharmacist: false,
      })),
      {
        ...DEMO_ADMIN,
        pharmacyIndex: null as number | null,
        admin: true,
        pharmacist: false,
      },
    ];
    const userIds = new Map<string, string>();
    for (const user of users) {
      const id = await persistDemoRow(
        client,
        row(
          'users',
          user.key,
          'users',
          [
            'email',
            'phone',
            'fullName',
            'passwordHash',
            'status',
            'failedLogins',
            'lockedUntil',
            'mfaEnabled',
            'mfaSecret',
          ],
          [
            user.email,
            null,
            user.name,
            passwordHash,
            'ACTIVE',
            0,
            null,
            user.admin,
            user.admin ? DEMO_ADMIN_TOTP_SECRET : null,
          ],
        ),
      );
      userIds.set(user.key, id);
      const role = await client.query<{ id: string }>('SELECT id FROM roles WHERE name=$1', [
        user.role,
      ]);
      if (!role.rows[0]) throw new Error(`Missing seeded role: ${user.role}`);
      await persistDemoRow(
        client,
        row(
          'user_role_assignments',
          `role-${user.key}`,
          'user_role_assignments',
          ['userId', 'roleId'],
          [id, role.rows[0].id],
        ),
      );
      if (user.pharmacyIndex !== null) {
        const pharmacyId = pharmacyIds[user.pharmacyIndex];
        const membershipKey = `membership-${user.key}`;
        const membershipId = await persistDemoRow(
          client,
          row(
            'pharmacy_memberships',
            membershipKey,
            'pharmacy_memberships',
            ['userId', 'pharmacyId', 'roleName', 'active'],
            [id, pharmacyId, user.role, true],
          ),
        );
        void membershipId;
      }
      if (user.pharmacist) {
        await persistDemoRow(
          client,
          row(
            'pharmacist_credentials',
            `credential-${user.key}`,
            'pharmacist_credentials',
            ['userId', 'registrationNumber', 'council', 'verified', 'verifiedAt'],
            [
              id,
              `DEMO-NOT-A-REAL-REG-${String((user.pharmacyIndex ?? 0) + 1).padStart(2, '0')}`,
              'DEMO ONLY - NOT A REGISTRATION COUNCIL',
              true,
              now,
            ],
          ),
        );
      }
      if (user.role === 'CUSTOMER') {
        const customerIndex = DEMO_CUSTOMERS.findIndex((customer) => customer.key === user.key);
        await persistDemoRow(
          client,
          row(
            'addresses',
            `address-${user.key}`,
            'addresses',
            ['userId', 'line1', 'line2', 'city', 'state', 'pincode'],
            [
              id,
              `DEMO ${customerIndex + 1} Fictional Road`,
              null,
              'DEMO City',
              'DEMO Region',
              '000010',
            ],
          ),
        );
      }
    }
    if (
      userIds.get(DEMO_ADMIN.key) !== adminId ||
      DEMO_CUSTOMERS.some((c, i) => userIds.get(c.key) !== customerIds[i]) ||
      DEMO_DELIVERY_PARTNERS.some((p, i) => userIds.get(p.key) !== deliveryIds[i]) ||
      DEMO_STAFF.filter((s) => s.role === 'PHARMACIST').some(
        (p, i) => userIds.get(p.key) !== pharmacistIds[i],
      )
    )
      throw new Error('Generated demo account identities do not match the fixture plan');

    const categoryIds: string[] = [];
    for (const category of DEMO_CATEGORIES)
      categoryIds.push(
        await persistDemoRow(
          client,
          row(
            'medicine_categories',
            category.key,
            'medicine_categories',
            ['name'],
            [category.name],
          ),
        ),
      );

    const medicineIds: string[] = [];
    for (const medicine of DEMO_MEDICINES)
      medicineIds.push(
        await persistDemoRow(
          client,
          row(
            'medicines',
            medicine.key,
            'medicines',
            [
              'name',
              'genericName',
              'manufacturer',
              'packSize',
              'categoryId',
              'requiresRx',
              'scheduleNote',
              'isChronicEligible',
              'active',
            ],
            [
              medicine.name,
              medicine.genericName,
              medicine.manufacturer,
              medicine.packSize,
              categoryIds[medicine.categoryIndex],
              medicine.requiresRx,
              medicine.scheduleNote,
              medicine.chronic,
              true,
            ],
          ),
        ),
      );

    const listingIds: string[][] = DEMO_PHARMACIES.map(() => []);
    for (let pharmacyIndex = 0; pharmacyIndex < DEMO_PHARMACIES.length; pharmacyIndex++) {
      for (let medicineIndex = 0; medicineIndex < DEMO_MEDICINES.length; medicineIndex++) {
        const key = `listing-p${pharmacyIndex + 1}-m${String(medicineIndex + 1).padStart(2, '0')}`;
        const pricePaise = 1250 + medicineIndex * 175 + pharmacyIndex * 225;
        const listingId = await persistDemoRow(
          client,
          row(
            'pharmacy_listings',
            key,
            'pharmacy_listings',
            ['pharmacyId', 'medicineId', 'pricePaise', 'mrpPaise', 'active'],
            [
              pharmacyIds[pharmacyIndex],
              medicineIds[medicineIndex],
              pricePaise,
              pricePaise + 500,
              pharmacyIndex < 3,
            ],
          ),
        );
        listingIds[pharmacyIndex][medicineIndex] = listingId;

        const validQuantity =
          medicineIndex === 0 && pharmacyIndex === 0
            ? 2
            : 18 + ((medicineIndex * 7 + pharmacyIndex * 3) % 43);
        const batches = [
          {
            key: `batch-${key}-current`,
            number: `DEMO-${String(pharmacyIndex + 1).padStart(2, '0')}-${String(medicineIndex + 1).padStart(2, '0')}-A`,
            expiry: dateDaysFromNow(240 + (medicineIndex % 5) * 30, now),
            quantity: validQuantity,
          },
          {
            key: `batch-${key}-older`,
            number: `DEMO-${String(pharmacyIndex + 1).padStart(2, '0')}-${String(medicineIndex + 1).padStart(2, '0')}-B`,
            expiry:
              medicineIndex === 49 && pharmacyIndex === 0
                ? dateDaysFromNow(-30, now)
                : dateDaysFromNow(90 + (medicineIndex % 4) * 30, now),
            quantity:
              medicineIndex === 49 && pharmacyIndex === 0
                ? 12
                : 12 + ((medicineIndex + pharmacyIndex) % 20),
          },
        ];
        for (const batch of batches) {
          const batchId = await persistDemoRow(
            client,
            row(
              'inventory_batches',
              batch.key,
              'inventory_batches',
              [
                'pharmacyId',
                'listingId',
                'batchNumber',
                'expiryDate',
                'quantityOnHand',
                'quantityReserved',
                'recalled',
              ],
              [
                pharmacyIds[pharmacyIndex],
                listingId,
                batch.number,
                sqlDate(batch.expiry),
                batch.quantity,
                0,
                false,
              ],
            ),
          );
          await persistDemoRow(
            client,
            row(
              'stock_movements',
              `receive-${batch.key}`,
              'stock_movements',
              ['batchId', 'type', 'quantity', 'reason', 'actorId', 'refType', 'refId', 'createdAt'],
              [
                batchId,
                'RECEIPT',
                batch.quantity,
                'Synthetic demo inventory opening balance',
                userIds.get(`owner-${String(pharmacyIndex + 1).padStart(2, '0')}`) ?? null,
                'demo_seed',
                batch.key,
                dateDaysFromNow(-20, now),
              ],
            ),
          );
        }
      }
    }

    for (let customerIndex = 0; customerIndex < DEMO_CUSTOMERS.length; customerIndex++) {
      const customerKey = DEMO_CUSTOMERS[customerIndex].key;
      const cartId = await persistDemoRow(
        client,
        row(
          'customer_carts',
          `cart-${customerKey}`,
          'customer_carts',
          ['customerId', 'createdAt', 'updatedAt'],
          [userIds.get(customerKey), dateDaysFromNow(-1, now), now],
        ),
      );
      if (customerIndex < 6) {
        for (let line = 0; line < (customerIndex % 2 === 0 ? 2 : 1); line++) {
          const medicineIndex = (customerIndex + line + 1) % DEMO_MEDICINES.length;
          await persistDemoRow(
            client,
            row(
              'customer_cart_items',
              `cart-line-${customerKey}-${line + 1}`,
              'customer_cart_items',
              ['cartId', 'listingId', 'quantity', 'createdAt', 'updatedAt'],
              [
                cartId,
                listingIds[0][medicineIndex],
                1 + ((customerIndex + line) % 2),
                dateDaysFromNow(-1, now),
                now,
              ],
            ),
          );
        }
      }
    }

    const prescriptionIds = new Map<number, string>();
    for (let orderIndex = 0; orderIndex < DEMO_ORDERS.length; orderIndex++) {
      const order = DEMO_ORDERS[orderIndex];
      if (typeof order.rx !== 'string') continue;
      const customerIndex = orderIndex % DEMO_CUSTOMERS.length;
      const prescriptionId = await persistDemoRow(
        client,
        row(
          'prescriptions',
          `prescription-${String(orderIndex + 1).padStart(2, '0')}`,
          'prescriptions',
          ['customerId', 'status', 'createdAt'],
          [
            userIds.get(DEMO_CUSTOMERS[customerIndex].key),
            order.rx === 'PENDING' ? 'PENDING_REVIEW' : order.rx,
            dateDaysFromNow(-4 + (orderIndex % 3), now),
          ],
        ),
      );
      prescriptionIds.set(orderIndex, prescriptionId);
      const storageKey = `private/demo-fixtures/${prescriptionId}.pdf`;
      const pdf = buildSyntheticPrescriptionPdf(orderIndex + 1);
      pendingDocuments.push({ key: storageKey, data: pdf });
      await persistDemoRow(
        client,
        row(
          'prescription_documents',
          `prescription-document-${orderIndex + 1}`,
          'prescription_documents',
          ['prescriptionId', 'storageKey', 'mimeType', 'sizeBytes', 'sha256', 'scanStatus'],
          [
            prescriptionId,
            storageKey,
            'application/pdf',
            pdf.length,
            createHash('sha256').update(pdf).digest('hex'),
            'CLEAN',
          ],
        ),
      );
      if (order.rx === 'APPROVED' || order.rx === 'REJECTED') {
        const pharmacist = pharmacistIds[customerIndex % pharmacistIds.length];
        await persistDemoRow(
          client,
          row(
            'prescription_reviews',
            `prescription-review-${orderIndex + 1}`,
            'prescription_reviews',
            ['prescriptionId', 'pharmacistId', 'decision', 'notes', 'createdAt'],
            [
              prescriptionId,
              pharmacist,
              order.rx,
              'Synthetic demo review outcome; no clinical document or decision.',
              dateDaysFromNow(-3, now),
            ],
          ),
        );
      }
    }

    const addressIds = new Map<string, string>();
    const addressRows = await client.query<{ id: string; userId: string }>(
      `SELECT id,"userId" FROM addresses WHERE id = ANY($1::uuid[])`,
      [DEMO_CUSTOMERS.map((customer) => demoId('addresses', `address-${customer.key}`))],
    );
    for (const address of addressRows.rows) addressIds.set(address.userId, address.id);

    for (let orderIndex = 0; orderIndex < DEMO_ORDERS.length; orderIndex++) {
      const fixture = DEMO_ORDERS[orderIndex];
      const orderNumber = String(orderIndex + 1).padStart(2, '0');
      const pharmacyIndex = orderIndex % 3;
      const customer = DEMO_CUSTOMERS[(orderIndex * 3) % DEMO_CUSTOMERS.length];
      const customerId = userIds.get(customer.key)!;
      const prescriptionId = prescriptionIds.get(orderIndex) ?? null;
      const medicineIndex =
        typeof fixture.rx === 'string'
          ? DEMO_MEDICINES.findIndex((medicine) => medicine.requiresRx)
          : (orderIndex + 1) % DEMO_MEDICINES.length;
      const listingId = listingIds[pharmacyIndex][medicineIndex];
      const quantity = 1 + (orderIndex % 2);
      const pricePaise = 1250 + medicineIndex * 175 + pharmacyIndex * 225;
      const subtotalPaise = pricePaise * quantity;
      const deliveryFeePaise = 3000;
      const createdAt = dateDaysFromNow(
        fixture.status === 'DELIVERED' && orderIndex === 14 ? 0 : -(orderIndex % 12),
        now,
      );
      const orderId = await persistDemoRow(
        client,
        row(
          'orders',
          `order-${orderNumber}`,
          'orders',
          [
            'customerId',
            'status',
            'paymentStatus',
            'subtotalPaise',
            'deliveryFeePaise',
            'totalPaise',
            'rxRequired',
            'prescriptionId',
            'idempotencyKey',
            'createdAt',
          ],
          [
            customerId,
            fixture.status,
            fixture.paymentStatus,
            subtotalPaise,
            deliveryFeePaise,
            subtotalPaise + deliveryFeePaise,
            typeof fixture.rx === 'string',
            prescriptionId,
            `demo-order-${orderNumber}`,
            createdAt,
          ],
        ),
      );
      await persistDemoRow(
        client,
        row(
          'order_addresses',
          `order-address-${orderNumber}`,
          'order_addresses',
          ['orderId', 'line1', 'line2', 'city', 'state', 'pincode'],
          [
            orderId,
            `DEMO ${orderNumber} Fictional Road`,
            null,
            'DEMO City',
            'DEMO Region',
            '000010',
          ],
        ),
      );
      const fulfilmentId = await persistDemoRow(
        client,
        row(
          'fulfilment_orders',
          `fulfilment-${orderNumber}`,
          'fulfilment_orders',
          ['orderId', 'pharmacyId', 'status', 'acceptedAt', 'acceptedById'],
          [
            orderId,
            pharmacyIds[pharmacyIndex],
            fixture.status,
            [
              'ACCEPTED',
              'PREPARING',
              'READY_FOR_DISPATCH',
              'OUT_FOR_DELIVERY',
              'DELIVERED',
            ].includes(fixture.status)
              ? createdAt
              : null,
            [
              'ACCEPTED',
              'PREPARING',
              'READY_FOR_DISPATCH',
              'OUT_FOR_DELIVERY',
              'DELIVERED',
            ].includes(fixture.status)
              ? userIds.get(`owner-${String(pharmacyIndex + 1).padStart(2, '0')}`)
              : null,
          ],
        ),
      );
      await persistDemoRow(
        client,
        row(
          'order_items',
          `order-item-${orderNumber}`,
          'order_items',
          [
            'orderId',
            'fulfilmentId',
            'listingId',
            'medicineName',
            'quantity',
            'unitPricePaise',
            'totalPaise',
          ],
          [
            orderId,
            fulfilmentId,
            listingId,
            DEMO_MEDICINES[medicineIndex].name,
            quantity,
            pricePaise,
            subtotalPaise,
          ],
        ),
      );
      const path = orderHistory(
        fixture.status,
        typeof fixture.rx === 'string',
        fixture.rx === 'REJECTED',
      );
      for (let eventIndex = 0; eventIndex < path.length; eventIndex++) {
        const toStatus = path[eventIndex];
        await persistDemoRow(
          client,
          row(
            'order_status_events',
            `order-event-${orderNumber}-${eventIndex + 1}`,
            'order_status_events',
            ['orderId', 'fromStatus', 'toStatus', 'actorId', 'note', 'createdAt'],
            [
              orderId,
              eventIndex ? path[eventIndex - 1] : null,
              toStatus,
              customerId,
              'Synthetic demo workflow event; no payment or external provider action occurred.',
              new Date(createdAt.getTime() + eventIndex * 60_000),
            ],
          ),
        );
      }
      if (
        ['ACCEPTED', 'PREPARING', 'READY_FOR_DISPATCH', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(
          fixture.status,
        )
      ) {
        const partnerId = deliveryIds[orderIndex % deliveryIds.length];
        await persistDemoRow(
          client,
          row(
            'deliveries',
            `delivery-${orderNumber}`,
            'deliveries',
            ['fulfilmentId', 'partnerId', 'status', 'proofNote', 'deliveredAt'],
            [
              fulfilmentId,
              partnerId,
              fixture.status === 'DELIVERED'
                ? 'DELIVERED'
                : fixture.status === 'OUT_FOR_DELIVERY'
                  ? 'PICKED_UP'
                  : 'ASSIGNED',
              fixture.status === 'DELIVERED'
                ? 'Synthetic demo delivery proof; no real delivery.'
                : null,
              fixture.status === 'DELIVERED' ? createdAt : null,
            ],
          ),
        );
      }
    }

    for (let index = 0; index < 5; index++) {
      const customer = DEMO_CUSTOMERS[index];
      const due = index === 0;
      const lastRefill = dateDaysFromNow(due ? -38 : -12, now);
      const estimatedRunOut = dateDaysFromNow(due ? -1 : 18 + index, now);
      const planId = await persistDemoRow(
        client,
        row(
          'chronic_refill_plans',
          `refill-plan-${index + 1}`,
          'chronic_refill_plans',
          ['customerId', 'status', 'whatsappOptIn', 'createdAt'],
          [userIds.get(customer.key), due ? 'PAUSED' : 'ACTIVE', false, dateDaysFromNow(-30, now)],
        ),
      );
      await persistDemoRow(
        client,
        row(
          'user_consents',
          `refill-consent-${index + 1}`,
          'user_consents',
          ['userId', 'purpose', 'version', 'granted', 'createdAt'],
          [
            userIds.get(customer.key),
            'REFILL_REMINDERS',
            'demo-synthetic-v1',
            true,
            dateDaysFromNow(-30, now),
          ],
        ),
      );
      const medicineIndex = index * 5;
      const itemId = await persistDemoRow(
        client,
        row(
          'chronic_refill_items',
          `refill-item-${index + 1}`,
          'chronic_refill_items',
          [
            'planId',
            'medicineId',
            'unitsSupplied',
            'unitsPerDay',
            'lastRefillAt',
            'adjustmentDays',
            'nextReminderAt',
            'estimatedRunOut',
            'active',
          ],
          [
            planId,
            medicineIds[medicineIndex],
            30,
            1,
            lastRefill,
            0,
            due
              ? dateDaysFromNow(-1, now)
              : dateDaysFromNow(
                  estimatedRunOut.getTime() - now.getTime() > 0 ? 15 + index : -1,
                  now,
                ),
            estimatedRunOut,
            true,
          ],
        ),
      );
      await persistDemoRow(
        client,
        row(
          'refill_events',
          `refill-event-${index + 1}`,
          'refill_events',
          ['itemId', 'type', 'createdAt'],
          [itemId, 'DEMO_PLAN_CREATED', dateDaysFromNow(-30, now)],
        ),
      );
      if (due) {
        await persistDemoRow(
          client,
          row(
            'refill_reminders',
            `refill-reminder-${index + 1}`,
            'refill_reminders',
            ['itemId', 'dueFor', 'status', 'sentAt', 'createdAt'],
            [itemId, estimatedRunOut, 'PENDING', null, now],
          ),
        );
      }
    }

    await assertDatabaseContainsOnlyThisDemo(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', [DEMO_DATASET]);
    client.release();
  }
  for (const document of pendingDocuments) await storage.put(document.key, document.data);
  await validateDemoData(pool, storage);
  return {
    pharmacies: DEMO_PHARMACIES.length,
    customers: DEMO_CUSTOMERS.length,
    medicines: DEMO_MEDICINES.length,
    orders: DEMO_ORDERS.length,
    refillPlans: 5,
  };
}

function orderHistory(status: string, requiresRx: boolean, rejectedRx: boolean): string[] {
  if (status === 'PENDING_PAYMENT') return ['PENDING_PAYMENT'];
  if (status === 'FAILED') return ['PENDING_PAYMENT', 'FAILED'];
  if (status === 'CANCELLED' && rejectedRx) return ['PENDING_PAYMENT', 'CANCELLED'];
  if (status === 'REJECTED') return ['PENDING_PAYMENT', 'AWAITING_PHARMACY', 'REJECTED'];
  const history = ['PENDING_PAYMENT'];
  if (requiresRx) history.push('AWAITING_PRESCRIPTION_REVIEW');
  if (status === 'AWAITING_PRESCRIPTION_REVIEW') return history;
  if (status === 'CANCELLED') return [...history, 'CANCELLED'];
  history.push('AWAITING_PHARMACY');
  if (status === 'AWAITING_PHARMACY') return history;
  history.push('ACCEPTED');
  if (status === 'ACCEPTED') return history;
  history.push('PREPARING');
  if (status === 'PREPARING') return history;
  history.push('READY_FOR_DISPATCH');
  if (status === 'READY_FOR_DISPATCH') return history;
  history.push('OUT_FOR_DELIVERY');
  if (status === 'OUT_FOR_DELIVERY') return history;
  return [...history, 'DELIVERED'];
}

export async function validateDemoData(pool: Pool, storage?: LocalStorage) {
  const counts = await pool.query<{
    pharmacies: number;
    customers: number;
    medicines: number;
    orders: number;
    batches: number;
    cartItems: number;
    refillPlans: number;
    prescriptions: number;
    documents: number;
    owners: number;
    pharmacists: number;
    inventoryStaff: number;
    deliveryPartners: number;
    activePharmacies: number;
    pendingPharmacies: number;
    pendingRx: number;
    rejectedRx: number;
    approvedRx: number;
    pendingPayments: number;
    pendingOrders: number;
    acceptedOrders: number;
    dispatchedOrders: number;
    completedOrders: number;
    lowStock: number;
    expiredStock: number;
    dueRefills: number;
    tagged: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='pharmacies') AS pharmacies,
       (SELECT count(*)::int FROM demo_record_registry r JOIN users u ON u.id=r."entityId" WHERE r.dataset=$1 AND r."entityType"='users' AND u.email LIKE 'customer%@demo.medeasy.test') AS customers,
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='medicines') AS medicines,
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='orders') AS orders,
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='inventory_batches') AS batches,
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='customer_cart_items') AS "cartItems",
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='chronic_refill_plans') AS "refillPlans",
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='prescriptions') AS prescriptions,
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1 AND "entityType"='prescription_documents') AS documents,
       (SELECT count(*)::int FROM demo_record_registry r JOIN users u ON u.id=r."entityId" JOIN user_role_assignments a ON a."userId"=u.id JOIN roles role ON role.id=a."roleId" WHERE r.dataset=$1 AND r."entityType"='users' AND role.name='PHARMACY_OWNER') AS owners,
       (SELECT count(*)::int FROM demo_record_registry r JOIN users u ON u.id=r."entityId" JOIN user_role_assignments a ON a."userId"=u.id JOIN roles role ON role.id=a."roleId" WHERE r.dataset=$1 AND r."entityType"='users' AND role.name='PHARMACIST') AS pharmacists,
       (SELECT count(*)::int FROM demo_record_registry r JOIN users u ON u.id=r."entityId" JOIN user_role_assignments a ON a."userId"=u.id JOIN roles role ON role.id=a."roleId" WHERE r.dataset=$1 AND r."entityType"='users' AND role.name='INVENTORY_STAFF') AS "inventoryStaff",
       (SELECT count(*)::int FROM demo_record_registry r JOIN users u ON u.id=r."entityId" JOIN user_role_assignments a ON a."userId"=u.id JOIN roles role ON role.id=a."roleId" WHERE r.dataset=$1 AND r."entityType"='users' AND role.name='DELIVERY_PARTNER') AS "deliveryPartners",
       (SELECT count(*)::int FROM pharmacies p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='pharmacies' WHERE r.dataset=$1 AND p."verificationStatus"='VERIFIED') AS "activePharmacies",
       (SELECT count(*)::int FROM pharmacies p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='pharmacies' WHERE r.dataset=$1 AND p."verificationStatus"='PENDING') AS "pendingPharmacies",
       (SELECT count(*)::int FROM prescriptions p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='prescriptions' WHERE r.dataset=$1 AND p.status='PENDING_REVIEW') AS "pendingRx",
       (SELECT count(*)::int FROM prescriptions p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='prescriptions' WHERE r.dataset=$1 AND p.status='REJECTED') AS "rejectedRx",
       (SELECT count(*)::int FROM prescriptions p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='prescriptions' WHERE r.dataset=$1 AND p.status='APPROVED') AS "approvedRx",
       (SELECT count(*)::int FROM orders o JOIN demo_record_registry r ON r."entityId"=o.id AND r."entityType"='orders' WHERE r.dataset=$1 AND o."paymentStatus"='PENDING') AS "pendingPayments",
       (SELECT count(*)::int FROM orders o JOIN demo_record_registry r ON r."entityId"=o.id AND r."entityType"='orders' WHERE r.dataset=$1 AND o.status='PENDING_PAYMENT') AS "pendingOrders",
       (SELECT count(*)::int FROM orders o JOIN demo_record_registry r ON r."entityId"=o.id AND r."entityType"='orders' WHERE r.dataset=$1 AND o.status='ACCEPTED') AS "acceptedOrders",
       (SELECT count(*)::int FROM orders o JOIN demo_record_registry r ON r."entityId"=o.id AND r."entityType"='orders' WHERE r.dataset=$1 AND o.status IN ('OUT_FOR_DELIVERY','READY_FOR_DISPATCH')) AS "dispatchedOrders",
       (SELECT count(*)::int FROM orders o JOIN demo_record_registry r ON r."entityId"=o.id AND r."entityType"='orders' WHERE r.dataset=$1 AND o.status='DELIVERED') AS "completedOrders",
       (SELECT count(*)::int FROM inventory_batches b JOIN demo_record_registry r ON r."entityId"=b.id AND r."entityType"='inventory_batches' WHERE r.dataset=$1 AND b."quantityOnHand"-b."quantityReserved" <= 5 AND b."expiryDate">current_date) AS "lowStock",
       (SELECT count(*)::int FROM inventory_batches b JOIN demo_record_registry r ON r."entityId"=b.id AND r."entityType"='inventory_batches' WHERE r.dataset=$1 AND b."expiryDate"<=current_date) AS "expiredStock",
       (SELECT count(*)::int FROM chronic_refill_items i JOIN demo_record_registry r ON r."entityId"=i.id AND r."entityType"='chronic_refill_items' WHERE r.dataset=$1 AND i."nextReminderAt"<=now()) AS "dueRefills",
       (SELECT count(*)::int FROM demo_record_registry WHERE dataset=$1) AS tagged`,
    [DEMO_DATASET],
  );
  const result = counts.rows[0];
  const expected = {
    pharmacies: 4,
    customers: 10,
    medicines: 50,
    orders: 20,
    batches: 400,
    cartItems: 9,
    refillPlans: 5,
    prescriptions: 6,
    documents: 6,
    owners: 4,
    pharmacists: 4,
    inventoryStaff: 4,
    deliveryPartners: 3,
    activePharmacies: 3,
    pendingPharmacies: 1,
    pendingRx: 2,
    rejectedRx: 1,
    approvedRx: 3,
    pendingPayments: 1,
    pendingOrders: 3,
    acceptedOrders: 3,
    dispatchedOrders: 2,
    completedOrders: 3,
    lowStock: 1,
    expiredStock: 1,
    dueRefills: 1,
  };
  for (const [key, count] of Object.entries(expected)) {
    if (result[key as keyof typeof result] !== count)
      throw new Error(
        `Demo validation failed: expected ${count} ${key}, found ${result[key as keyof typeof result]}`,
      );
  }
  const safety = await pool.query(
    `SELECT
       (SELECT count(*) FROM pharmacies p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='pharmacies' WHERE r.dataset=$1 AND p."whatsappEnabled") AS pharmacy_whatsapp_enabled,
       (SELECT count(*) FROM chronic_refill_plans p JOIN demo_record_registry r ON r."entityId"=p.id AND r."entityType"='chronic_refill_plans' WHERE r.dataset=$1 AND p."whatsappOptIn") AS refill_whatsapp_opted_in`,
    [DEMO_DATASET],
  );
  if (
    Number(safety.rows[0].pharmacy_whatsapp_enabled) ||
    Number(safety.rows[0].refill_whatsapp_opted_in)
  )
    throw new Error('Demo validation failed: a demo WhatsApp setting is enabled');
  if (storage) {
    const documents = await pool.query<{ storageKey: string; sha256: string }>(
      `SELECT d."storageKey",d.sha256
         FROM prescription_documents d
         JOIN demo_record_registry r ON r."entityType"='prescription_documents' AND r."entityId"=d.id
        WHERE r.dataset=$1`,
      [DEMO_DATASET],
    );
    for (const document of documents.rows) {
      const bytes = await storage.get(document.storageKey);
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (digest !== document.sha256)
        throw new Error(`Demo prescription document checksum mismatch: ${document.storageKey}`);
    }
  }
  return { ...result };
}

async function main() {
  const connectionString = assertDemoSeedEnvironment(
    process.env.NODE_ENV,
    process.env.DEMO_DATABASE_URL,
    process.env.DATABASE_URL,
  );
  const pool = new Pool({ connectionString });
  const storageDir = process.env.LOCAL_STORAGE_DIR ?? './uploads-local';
  const demoNow = new Date();
  demoNow.setUTCHours(12, 0, 0, 0);
  try {
    const result = await seedDemoData(pool, new LocalStorage(storageDir), demoNow);
    console.log('Demo dataset seeded and validated:', JSON.stringify(result));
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
