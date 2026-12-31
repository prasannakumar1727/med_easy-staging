import { Pool, PoolClient } from 'pg';
import { DEMO_DATASET, demoId, resolveDemoSeedTarget } from './demo-seed-data';

/**
 * Synthetic records for the admin pages (payouts, settlements, onboarding, support,
 * notifications, reconciliation and activity), linked to the existing demo dataset.
 * Safe to re-run: it only adds rows and rewords its own tickets. No provider is called and no money moves.
 */
export async function seedDemoOps(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  resolveDemoSeedTarget(env);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [DEMO_DATASET]);
    const added = await insertAll(client);
    await client.query('COMMIT');
    return added;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function insertAll(client: PoolClient) {
  let added = 0;
  const now = Date.now();
  const daysAgo = (days: number) => new Date(now - days * 86_400_000);
  const n = (i: number) => String(i).padStart(2, '0');
  const user = (key: string) => demoId('users', key);

  /** Inserts one row unless it (or a unique twin) exists, and registers only what it inserted. */
  const add = async (table: string, key: string, row: Record<string, unknown>) => {
    const id = demoId(table, key);
    const columns = ['id', ...Object.keys(row)];
    const inserted = await client.query(
      `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(',')})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})
       ON CONFLICT DO NOTHING RETURNING id`,
      [id, ...Object.values(row)],
    );
    if (!inserted.rowCount) return id;
    added += 1;
    await client.query(
      `INSERT INTO demo_record_registry (dataset,"fixtureKey","entityType","entityId")
       VALUES ($1,$2,$3,$4) ON CONFLICT (dataset,"fixtureKey") DO NOTHING`,
      [DEMO_DATASET, `ops-${table}-${key}`, table, id],
    );
    return id;
  };

  const orders = (
    await client.query<{
      key: string;
      id: string;
      customerId: string;
      paymentStatus: string;
      subtotalPaise: string;
      deliveryFeePaise: string;
      totalPaise: string;
      createdAt: Date;
      fulfilmentId: string;
      pharmacyId: string;
      deliveryId: string | null;
      partnerId: string | null;
      deliveryStatus: string | null;
    }>(
      `SELECT r."fixtureKey" AS key, o.id, o."customerId", o."paymentStatus", o."subtotalPaise",
              o."deliveryFeePaise", o."totalPaise", o."createdAt", f.id AS "fulfilmentId",
              f."pharmacyId", d.id AS "deliveryId", d."partnerId", d.status AS "deliveryStatus"
         FROM demo_record_registry r
         JOIN orders o ON o.id=r."entityId"
         JOIN fulfilment_orders f ON f."orderId"=o.id
         LEFT JOIN deliveries d ON d."fulfilmentId"=f.id
        WHERE r.dataset=$1 AND r."entityType"='orders'
        ORDER BY r."fixtureKey"`,
      [DEMO_DATASET],
    )
  ).rows;
  if (!orders.length) throw new Error('Seed the demo dataset first: no demo orders found');
  const order = (i: number) => orders.find((o) => o.key === `order-${n(i)}`);
  const admin = user('admin');

  // Payout UPI accounts. The handles are invented and cannot receive money.
  const account = (
    key: string,
    entityType: 'PHARMACY' | 'DELIVERY_PARTNER',
    entityId: string,
    ownerUserId: string,
    name: string,
    status: 'VERIFIED' | 'PENDING_VERIFICATION' | 'REJECTED',
  ) =>
    add('payout_accounts', key, {
      entityType,
      entityId,
      ownerUserId,
      upiVpa: `demo.${key.replace(/-/g, '')}@demoupi`,
      accountHolderName: name,
      verificationStatus: status,
      verificationNotes:
        status === 'REJECTED' ? 'Synthetic example: account holder name mismatch.' : null,
      verifiedById: status === 'PENDING_VERIFICATION' ? null : admin,
      verifiedAt: status === 'PENDING_VERIFICATION' ? null : daysAgo(8),
      createdAt: daysAgo(14),
      updatedAt: daysAgo(8),
    });
  const pharmacyStates = ['VERIFIED', 'VERIFIED', 'VERIFIED', 'PENDING_VERIFICATION'] as const;
  for (const [i, status] of pharmacyStates.entries())
    await account(
      `pharmacy-${n(i + 1)}`,
      'PHARMACY',
      demoId('pharmacies', `pharmacy-${n(i + 1)}`),
      user(`owner-${n(i + 1)}`),
      `DEMO Pharmacy ${n(i + 1)}`,
      status,
    );
  const riderStates = ['VERIFIED', 'PENDING_VERIFICATION', 'VERIFIED'] as const;
  for (const [i, status] of riderStates.entries())
    await account(
      `delivery-${n(i + 1)}`,
      'DELIVERY_PARTNER',
      user(`delivery-${n(i + 1)}`),
      user(`delivery-${n(i + 1)}`),
      `DEMO Delivery Partner ${n(i + 1)}`,
      status,
    );

  // Payments and ledger entries for every paid demo order, so reconciliation balances.
  for (const o of orders.filter((x) => x.paymentStatus === 'PAID')) {
    const cod = o.key === 'order-17';
    const paymentId = await add('payments', o.key, {
      orderId: o.id,
      provider: cod ? 'cod' : 'demo',
      providerRef: `DEMO-PAY-${o.key}`,
      amountPaise: o.totalPaise,
      status: 'PAID',
      createdAt: o.createdAt,
    });
    await add('financial_ledger_entries', `capture-${o.key}`, {
      orderId: o.id,
      entryType: 'PAYMENT_CAPTURED',
      amountPaise: o.totalPaise,
      memo: 'Synthetic demo entry; no money moved.',
      createdAt: o.createdAt,
    });
    if (o.key !== 'order-16') continue;
    await add('refunds', o.key, {
      paymentId,
      orderId: o.id,
      amountPaise: 500,
      status: 'PROCESSED',
      requestedById: user('owner-01'),
      approvedById: admin,
      reason: 'Synthetic example: goodwill partial refund for damaged outer packaging.',
      refundType: 'ITEM',
      processedAt: daysAgo(2),
      createdAt: daysAgo(3),
    });
    await add('financial_ledger_entries', `refund-${o.key}`, {
      orderId: o.id,
      entryType: 'REFUND',
      amountPaise: -500,
      memo: 'Synthetic demo refund; no money moved.',
      createdAt: daysAgo(2),
    });
  }

  // Settlements for delivered demo fulfilments: the first is settled, the others are pending.
  for (const [i, number] of [15, 16, 17].entries()) {
    const o = order(number);
    if (!o?.deliveryId || !o.partnerId || o.deliveryStatus !== 'DELIVERED') continue;
    const settled = i === 0;
    const subtotal = BigInt(o.subtotalPaise);
    const deduction = (subtotal * 500n) / 10_000n;
    const common = {
      orderId: o.id,
      fulfilmentId: o.fulfilmentId,
      status: settled ? 'SETTLED' : 'PENDING_SETTLEMENT',
      settledById: settled ? admin : null,
      settledAt: settled ? daysAgo(1) : null,
      notes: 'Synthetic demo record; no transfer was made.',
      createdAt: daysAgo(4 - i),
      updatedAt: daysAgo(1),
    };
    await add('pharmacy_settlements', o.key, {
      ...common,
      pharmacyId: o.pharmacyId,
      medicineSubtotalPaise: subtotal.toString(),
      commissionBps: 500,
      deductionPaise: deduction.toString(),
      netPayablePaise: (subtotal - deduction).toString(),
      settlementRef: settled ? 'DEMO-UTR-PHARMACY-0001' : null,
      payoutVpaMasked: 'de***@demoupi',
    });
    await add('delivery_settlements', o.key, {
      ...common,
      deliveryId: o.deliveryId,
      partnerId: o.partnerId,
      deliveryFeePaise: o.deliveryFeePaise,
      payoutPaise: o.deliveryFeePaise,
      settlementRef: settled ? 'DEMO-UTR-RIDER-0001' : null,
      payoutVpaMasked: 'de***@demoupi',
    });
  }

  // Onboarding applications.
  const review = (status: string) => ({
    status,
    reviewedById: status === 'PENDING_REVIEW' ? null : admin,
    reviewedAt: status === 'PENDING_REVIEW' ? null : daysAgo(5),
    reviewNotes: status === 'REJECTED' ? 'Synthetic example: document was unreadable.' : null,
  });
  const states = ['PENDING_REVIEW', 'APPROVED', 'REJECTED'];
  for (const [i, status] of states.entries()) {
    await add('pharmacy_onboarding_applications', String(i + 1), {
      pharmacyName: `DEMO Applicant Pharmacy ${i + 1}`,
      ownerName: `DEMO Applicant Owner ${i + 1}`,
      email: `apply-pharmacy${i + 1}@demo.medeasy.test`,
      phone: '0000000000',
      city: 'DEMO City',
      pincode: '000010',
      servicePincodes: ['000010'],
      licenseNumber: `DEMO-NOT-A-REAL-LICENSE-A${i + 1}`,
      documentReference: 'DEMO-NO-DOCUMENT',
      upiVpa: `demo.applicant${i + 1}@demoupi`,
      createdAt: daysAgo(6 + i),
      ...review(status),
    });
    await add('delivery_onboarding_applications', String(i + 1), {
      fullName: `DEMO Applicant Rider ${i + 1}`,
      email: `apply-rider${i + 1}@demo.medeasy.test`,
      phone: '0000000000',
      city: 'DEMO City',
      vehicleType: ['Scooter', 'Motorcycle', 'Bicycle'][i],
      identityDocRef: 'DEMO-NO-DOCUMENT',
      upiVpa: `demo.rider${i + 1}@demoupi`,
      createdAt: daysAgo(6 + i),
      ...review(status),
    });
  }

  // Support tickets and notification history, tied to the order's own customer.
  const tickets = [
    [14, 'DELIVERY', 'Rider location not updating', 'OPEN', null],
    [7, 'PAYMENT', 'Paid but the order still says waiting', 'OPEN', null],
    [
      9,
      'PRESCRIPTION',
      'Question about my approved prescription',
      'IN_PROGRESS',
      'Asked the pharmacy to confirm.',
    ],
    [16, 'ORDER', 'Outer packaging was damaged', 'RESOLVED', 'Partial refund recorded.'],
    [
      15,
      'ACCOUNT',
      'How do I change my delivery address?',
      'CLOSED',
      'Explained the address book.',
    ],
  ] as const;
  for (const [i, [number, category, subject, status, note]] of tickets.entries()) {
    const o = order(number);
    if (!o) continue;
    const description = `Synthetic demo ticket: "${subject}". No real customer is involved.`;
    const ticketId = await add('support_tickets', String(i + 1), {
      userId: o.customerId,
      orderId: o.id,
      category,
      subject,
      description,
      status,
      adminNotes: note,
      assignedToId: note ? admin : null,
      resolvedAt: status === 'RESOLVED' || status === 'CLOSED' ? daysAgo(1) : null,
      createdAt: daysAgo(i + 1),
      updatedAt: daysAgo(1),
    });
    // Corrects the wording on tickets written by an earlier run of this script.
    await client.query(
      'UPDATE support_tickets SET description=$2 WHERE id=$1 AND description<>$2',
      [ticketId, description],
    );
  }
  const notices = [
    [13, 'IN_APP', 'order.ready', 'Your demo order is ready for dispatch.', 'SENT', null],
    [14, 'IN_APP', 'order.out_for_delivery', 'Your demo order is out for delivery.', 'SENT', null],
    [
      15,
      'EMAIL',
      'order.delivered',
      'Your demo order was delivered.',
      'FAILED',
      'Simulated failure for the demo; no email was sent.',
    ],
    [
      8,
      'WHATSAPP',
      'order.accepted',
      'Your demo order was accepted.',
      'SKIPPED',
      'WhatsApp is disabled in the demo.',
    ],
  ] as const;
  for (const [i, [number, channel, eventKey, message, status, lastError]] of notices.entries()) {
    const o = order(number);
    if (!o) continue;
    await add('order_notifications', String(i + 1), {
      orderId: o.id,
      userId: o.customerId,
      channel,
      eventKey,
      message,
      status,
      attempts: status === 'SKIPPED' ? 0 : 1,
      lastError,
      sentAt: status === 'SENT' ? daysAgo(1) : null,
      createdAt: daysAgo(1 + i / 10),
    });
  }

  // Daily snapshots for the three previous days (illustrative figures).
  for (const i of [1, 2, 3]) {
    const reportDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      daysAgo(i),
    );
    await add('reconciliation_runs', reportDate, {
      reportDate,
      upiCapturedPaise: 42_000 - i * 6_000,
      codCollectedPaise: i === 2 ? 0 : 8_500,
      refundsProcessedPaise: i === 2 ? 500 : 0,
      discrepancyCount: 0,
      notes: 'Synthetic demo snapshot',
      closedById: admin,
      createdAt: daysAgo(i),
    });
  }

  // Activity for the audit and security pages.
  const activity = [
    ['pharmacy.verified', 'pharmacy', demoId('pharmacies', 'pharmacy-03'), admin],
    ['payout_account.verified', 'payout_account', demoId('payout_accounts', 'pharmacy-01'), admin],
    ['settlement.pharmacy_settled', 'pharmacy_settlement', order(15)?.id, admin],
    ['prescription.approved', 'prescription', order(9)?.id, user('owner-03')],
    ['support.ticket_update', 'support_ticket', demoId('support_tickets', '4'), admin],
  ] as const;
  for (const [i, [action, entityType, entityId, actorId]] of activity.entries())
    await add('audit_events', String(i + 1), {
      actorId,
      action,
      entityType,
      entityId: entityId ?? null,
      createdAt: daysAgo((i + 1) / 4),
    });
  const events = ['LOGIN_FAILED', 'RATE_LIMITED', 'LOGIN_FAILED'];
  for (const [i, type] of events.entries())
    await add('security_events', String(i + 1), {
      type,
      userId: user(`customer-${n(i + 1)}`),
      detail: 'Synthetic demo event',
      createdAt: daysAgo(i + 1),
    });

  return added;
}

if (require.main === module) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  seedDemoOps(pool)
    .then((count) => console.log(`Demo operations records added: ${count}`))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
