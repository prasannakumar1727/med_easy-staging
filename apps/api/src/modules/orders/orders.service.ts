import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import {
  allocateDeliveryFeeAcrossFulfilments,
  assertFulfilmentTransition,
  assertTransition,
  CANCELLABLE_FULFILMENT_STATUSES,
  canPharmacyAccept,
  COD_MAX_AMOUNT_PAISE,
  deriveParentOrderStatus,
  FulfilmentStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '@med-easy/shared';
import { Db, Tx } from '../../database/db';
import { DEMO_MEDICINES } from '../../database/demo-seed-data';
import { AppError, badRequest, forbidden, notFound } from '../../common/errors';
import { uuid } from '../../common/validation';
import { audit } from '../../common/audit';
import { Env, publicUpiConfig } from '../../config/env';
import {
  consumeFulfilmentStock,
  releaseFulfilmentStock,
  releaseOrderItemStock,
  releaseOrderStock,
  reserveStock,
} from './inventory.repo';
import { SettlementsService } from '../settlements/settlements.service';
import type { Principal } from '../../common/auth';

export const checkoutSchema = z.object({
  items: z
    .array(z.object({ listingId: uuid, quantity: z.number().int().min(1).max(20) }))
    .min(1)
    .max(30),
  addressId: uuid,
  prescriptionId: uuid.optional(),
  paymentMethod: z.enum(['UPI', 'COD']).default('UPI'),
  allowSplitFulfilment: z.boolean().optional().default(false),
});
const DELIVERY_FEE_PAISE = 3000n; // configurable later; never taken from client

interface OrderRow {
  id: string;
  customerId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  subtotalPaise: string;
  deliveryFeePaise: string;
  totalPaise: string;
  rxRequired: boolean;
  prescriptionId: string | null;
}

interface FRow {
  fulfilmentId: string;
  pharmacyId: string;
  verificationStatus: string;
  orderId: string;
  orderStatus: OrderStatus;
  status: FulfilmentStatus;
  paymentStatus: PaymentStatus;
  rxRequired: boolean;
  prescriptionId: string | null;
  medicineSubtotalPaise: string;
  allocatedDeliveryFeePaise: string;
  deliverySubsidyPaise: string;
}

@Injectable()
export class OrdersService {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  checkoutDeliveryFee() {
    return DELIVERY_FEE_PAISE.toString();
  }

  checkoutPaymentOptions() {
    return {
      deliveryFeePaise: DELIVERY_FEE_PAISE.toString(),
      splitDeliverySubsidyPaise: this.env.SPLIT_DELIVERY_SUBSIDY_PAISE || '0',
      paymentsEnabled: this.env.PAYMENT_PROVIDER !== 'disabled',
      codEnabled: this.env.PAYMENT_PROVIDER !== 'disabled' && this.env.COD_ENABLED === 'true',
      codMaxPaise: COD_MAX_AMOUNT_PAISE.toString(),
      upi: publicUpiConfig(this.env),
    };
  }

  /** Transitions a parent order directly (used for single-step parent transitions like payment capture). */
  async transition(
    c: Tx,
    orderId: string,
    from: OrderStatus,
    to: OrderStatus,
    actorId: string | null,
    note?: string,
  ) {
    try {
      assertTransition(from, to);
    } catch {
      throw new AppError(
        409,
        'STATE_CONFLICT',
        'That action is not allowed for the order in its current state',
      );
    }
    const r = await c.query(`UPDATE orders SET status=$3 WHERE id=$1 AND status=$2`, [
      orderId,
      from,
      to,
    ]);
    if (r.rowCount !== 1)
      throw new AppError(409, 'STATE_CONFLICT', 'Order was changed by another action');
    await c.query(
      `INSERT INTO order_status_events ("orderId","fromStatus","toStatus","actorId",note) VALUES ($1,$2,$3,$4,$5)`,
      [orderId, from, to, actorId, note ?? null],
    );
  }

  /** Transitions a single child fulfilment record independently with audit logging. */
  async transitionFulfilment(
    c: Tx,
    fulfilmentId: string,
    orderId: string,
    from: FulfilmentStatus,
    to: FulfilmentStatus,
    actorId: string | null,
    note?: string,
  ) {
    try {
      assertFulfilmentTransition(from, to);
    } catch {
      throw new AppError(
        409,
        'STATE_CONFLICT',
        `That action is not allowed for the fulfilment in its current state (${from})`,
      );
    }
    const r = await c.query(
      `UPDATE fulfilment_orders SET status=$3, "updatedAt"=now() WHERE id=$1 AND status=$2`,
      [fulfilmentId, from, to],
    );
    if (r.rowCount !== 1) {
      throw new AppError(409, 'STATE_CONFLICT', 'Fulfilment was changed by another action');
    }
    await c.query(
      `INSERT INTO fulfilment_status_events ("fulfilmentId","orderId","fromStatus","toStatus","actorId",note)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [fulfilmentId, orderId, from, to, actorId, note ?? null],
    );
  }

  /**
   * Moves all PENDING child fulfilments to the given status (e.g. after payment capture / COD)
   * and recalculates the parent order status.
   */
  async activatePendingFulfilments(
    c: Tx,
    orderId: string,
    to: 'AWAITING_PRESCRIPTION_REVIEW' | 'AWAITING_PHARMACY',
    actorId: string | null,
    note?: string,
  ) {
    const rows = (
      await c.query<{ id: string; status: FulfilmentStatus }>(
        `SELECT id, status FROM fulfilment_orders WHERE "orderId"=$1 AND status='PENDING' FOR UPDATE`,
        [orderId],
      )
    ).rows;
    for (const row of rows) {
      await this.transitionFulfilment(c, row.id, orderId, row.status, to, actorId, note);
    }
  }

  /** Advances all fulfilments waiting on prescription review to AWAITING_PHARMACY and resyncs parent. */
  async releaseFulfilmentsAfterRxApproval(c: Tx, orderId: string, actorId: string | null) {
    const rows = (
      await c.query<{ id: string; status: FulfilmentStatus }>(
        `SELECT id, status FROM fulfilment_orders WHERE "orderId"=$1 AND status='AWAITING_PRESCRIPTION_REVIEW' FOR UPDATE`,
        [orderId],
      )
    ).rows;
    for (const row of rows) {
      await this.transitionFulfilment(
        c,
        row.id,
        orderId,
        row.status,
        'AWAITING_PHARMACY',
        actorId,
        'prescription approved',
      );
    }
    return this.syncParentOrderStatus(c, orderId, actorId, 'prescription approved');
  }

  /**
   * Re-derives the parent order's consolidated status strictly from all non-REASSIGNED child
   * fulfilments. Guarantees delivering or rejecting one leg NEVER corrupts the parent order
   * while other fulfilments remain active.
   */
  async syncParentOrderStatus(
    c: Tx,
    orderId: string,
    actorId: string | null,
    note?: string,
  ): Promise<OrderStatus> {
    const ord = (
      await c.query<{ status: OrderStatus }>(`SELECT status FROM orders WHERE id=$1 FOR UPDATE`, [
        orderId,
      ])
    ).rows[0];
    if (!ord) throw notFound('Order not found');
    const children = (
      await c.query<{ status: FulfilmentStatus }>(
        `SELECT status FROM fulfilment_orders WHERE "orderId"=$1`,
        [orderId],
      )
    ).rows;
    const derived = deriveParentOrderStatus(
      children.map((r) => r.status),
      ord.status,
    );
    if (derived !== ord.status) {
      await c.query(`UPDATE orders SET status=$2 WHERE id=$1`, [orderId, derived]);
      await c.query(
        `INSERT INTO order_status_events ("orderId","fromStatus","toStatus","actorId",note)
         VALUES ($1,$2,$3,$4,$5)`,
        [orderId, ord.status, derived, actorId, note ?? 'aggregated from child fulfilments'],
      );
    }
    return derived;
  }

  /** Idempotent checkout: the same (customer, Idempotency-Key) always yields the same order. */
  async checkout(customerId: string, idemKey: string, input: z.infer<typeof checkoutSchema>) {
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(idemKey))
      throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header is required');
    if (this.env.PAYMENT_PROVIDER === 'disabled')
      throw new AppError(503, 'PAYMENTS_DISABLED', 'Checkout is disabled in this staging environment');
    const existing = await this.db.one<{ id: string }>(
      `SELECT id FROM orders WHERE "customerId"=$1 AND "idempotencyKey"=$2`,
      [customerId, idemKey],
    );
    if (existing) return { orderId: existing.id, replayed: true };
    try {
      const orderId = await this.db.tx(async (c) => {
        const addr = (
          await c.query(
            `SELECT line1,line2,city,state,pincode FROM addresses WHERE id=$1 AND "userId"=$2`,
            [input.addressId, customerId],
          )
        ).rows[0];
        if (!addr) throw notFound('Address not found');
        const ids = input.items.map((i) => i.listingId);
        const listings = (
          await c.query<{
            id: string;
            pharmacyId: string;
            medicineId: string;
            pricePaise: string;
            name: string;
            requiresRx: boolean;
            verificationStatus: string;
            servicePincodes: string[];
          }>(
            `SELECT l.id, l."pharmacyId", l."medicineId", l."pricePaise", m.name, m."requiresRx", p."verificationStatus", p."servicePincodes"
             FROM pharmacy_listings l JOIN medicines m ON m.id=l."medicineId" JOIN pharmacies p ON p.id=l."pharmacyId"
            WHERE l.id = ANY($1::uuid[]) AND l.active AND m.active`,
            [ids],
          )
        ).rows;
        if (listings.length !== new Set(ids).size)
          throw notFound('One or more items are unavailable');
        const pharmacyIds = new Set(listings.map((l) => l.pharmacyId));
        if (pharmacyIds.size !== 1 && !input.allowSplitFulfilment)
          throw badRequest('SINGLE_PHARMACY_ONLY', 'All items must be fulfilled by one pharmacy');
        const byId = new Map(listings.map((l) => [l.id, l]));
        const unverified = listings.find((l) => l.verificationStatus !== 'VERIFIED');
        if (unverified)
          throw new AppError(409, 'PHARMACY_NOT_VERIFIED', 'This pharmacy cannot take orders yet');
        const unserviceable = listings.find((l) => !l.servicePincodes.includes(addr.pincode));
        if (unserviceable)
          throw new AppError(409, 'NOT_SERVICEABLE', 'Delivery is not available to this pincode');
        const isSplitOrder = pharmacyIds.size > 1;
        const rxRequired = listings.some((l) => l.requiresRx);
        if (rxRequired) {
          if (this.env.RX_MEDICINE_SALES_ENABLED !== 'true')
            throw new AppError(
              409,
              'RX_SALES_DISABLED',
              'Prescription medicine sales are not enabled',
            );
          if (!input.prescriptionId)
            throw badRequest('PRESCRIPTION_REQUIRED', 'A prescription is required for this order');
          const rx = (
            await c.query(
              `SELECT id FROM prescriptions WHERE id=$1 AND "customerId"=$2 AND status NOT IN ('REJECTED')`,
              [input.prescriptionId, customerId],
            )
          ).rows[0];
          if (!rx) throw notFound('Prescription not found');
        }
        // Authoritative pricing from the database.
        let subtotal = 0n;
        const lines = input.items.map((i) => {
          const l = byId.get(i.listingId)!;
          const t = BigInt(l.pricePaise) * BigInt(i.quantity);
          subtotal += t;
          return { l, qty: i.quantity, t };
        });
        const total = subtotal + DELIVERY_FEE_PAISE;
        const paymentMethod: PaymentMethod = input.paymentMethod ?? 'UPI';
        if (paymentMethod === 'COD') {
          if (this.env.COD_ENABLED !== 'true')
            throw new AppError(
              409,
              'COD_DISABLED',
              'Cash on Delivery is currently disabled on this platform',
            );
          if (total > COD_MAX_AMOUNT_PAISE)
            throw new AppError(
              409,
              'COD_LIMIT_EXCEEDED',
              'Cash on Delivery is available only for orders up to ₹5,000.00',
            );
        }
        const o = (
          await c.query<{ id: string }>(
            `INSERT INTO orders ("customerId", status, "paymentStatus", "subtotalPaise", "deliveryFeePaise", "totalPaise", "rxRequired", "prescriptionId", "idempotencyKey", "isSplitOrder", "deliveryMode")
           VALUES ($1,'PENDING_PAYMENT',$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
            [
              customerId,
              paymentMethod === 'COD' ? 'PENDING' : 'UNPAID',
              subtotal,
              DELIVERY_FEE_PAISE,
              total,
              rxRequired,
              input.prescriptionId ?? null,
              idemKey,
              isSplitOrder,
              isSplitOrder ? 'MULTI_PICKUP' : 'SINGLE',
            ],
          )
        ).rows[0];
        const demoCustomer = await c.query(
          `SELECT 1 FROM demo_record_registry
            WHERE dataset='medeasy-demo-v1' AND "entityType"='users' AND "entityId"=$1`,
          [customerId],
        );
        if (demoCustomer.rowCount) {
          await c.query(
            `INSERT INTO demo_record_registry (dataset,"fixtureKey","entityType","entityId")
             VALUES ('medeasy-demo-v1',$1,'orders',$2)`,
            [`runtime-order:${o.id}`, o.id],
          );
        }
        await c.query(
          `INSERT INTO order_addresses ("orderId",line1,line2,city,state,pincode) VALUES ($1,$2,$3,$4,$5,$6)`,
          [o.id, addr.line1, addr.line2, addr.city, addr.state, addr.pincode],
        );
        // Group items by pharmacy -> one child fulfilment_order per allocated pharmacy.
        const byPharm = new Map<string, typeof lines>();
        for (const ln of lines) {
          const group = byPharm.get(ln.l.pharmacyId) ?? [];
          group.push(ln);
          byPharm.set(ln.l.pharmacyId, group);
        }
        const sortedGroups = Array.from(byPharm.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        // Explicit, exact integer-paise delivery fee split across fulfilments (never overpays!).
        const subsidyPaise = BigInt(this.env.SPLIT_DELIVERY_SUBSIDY_PAISE || '0');
        const feeSplits = allocateDeliveryFeeAcrossFulfilments(
          DELIVERY_FEE_PAISE,
          sortedGroups.length,
          subsidyPaise,
        );

        for (let idx = 0; idx < sortedGroups.length; idx++) {
          const [pharmacyId, group] = sortedGroups[idx];
          const splitFee = feeSplits[idx];
          const fSubtotal = group.reduce((s, ln) => s + ln.t, 0n);
          const f = (
            await c.query<{ id: string }>(
              `INSERT INTO fulfilment_orders ("orderId","pharmacyId",status,"medicineSubtotalPaise","allocatedDeliveryFeePaise","deliverySubsidyPaise")
               VALUES ($1,$2,'PENDING',$3,$4,$5) RETURNING id`,
              [o.id, pharmacyId, fSubtotal, splitFee.allocatedFeePaise, splitFee.subsidyPaise],
            )
          ).rows[0];
          await c.query(
            `INSERT INTO fulfilment_status_events ("fulfilmentId","orderId","toStatus","actorId",note)
             VALUES ($1,$2,'PENDING',$3,'order placed')`,
            [f.id, o.id, customerId],
          );
          for (const ln of group.sort((a, b) => a.l.id.localeCompare(b.l.id))) {
            const it = (
              await c.query<{ id: string }>(
                `INSERT INTO order_items ("orderId","fulfilmentId","listingId","medicineId","medicineName",quantity,"unitPricePaise","totalPaise","itemStatus")
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') RETURNING id`,
                [
                  o.id,
                  f.id,
                  ln.l.id,
                  ln.l.medicineId,
                  ln.l.name,
                  ln.qty,
                  ln.l.pricePaise,
                  ln.t,
                ],
              )
            ).rows[0];
            await reserveStock(c, ln.l.id, ln.qty, it.id);
          }
        }
        const ph = listings[0];
        await c.query(
          `INSERT INTO order_status_events ("orderId","toStatus","actorId") VALUES ($1,'PENDING_PAYMENT',$2)`,
          [o.id, customerId],
        );
        if (paymentMethod === 'COD') {
          await c.query(
            `INSERT INTO payments ("orderId", provider, "providerRef", "amountPaise", status)
             VALUES ($1,'cod',$2,$3,'PENDING')`,
            [o.id, `cod_${randomBytes(8).toString('hex')}`, total],
          );
          const nextStatus: 'AWAITING_PRESCRIPTION_REVIEW' | 'AWAITING_PHARMACY' = rxRequired
            ? 'AWAITING_PRESCRIPTION_REVIEW'
            : 'AWAITING_PHARMACY';
          await this.activatePendingFulfilments(
            c,
            o.id,
            nextStatus,
            customerId,
            'cash on delivery selected',
          );
          await this.syncParentOrderStatus(c, o.id, customerId, 'cash on delivery selected');
        }
        await audit(c, {
          actorId: customerId,
          action: 'order.create',
          entityType: 'order',
          entityId: o.id,
          pharmacyId: ph.pharmacyId,
          meta: {
            paymentMethod,
            isSplitOrder,
            fulfilmentCount: sortedGroups.length,
            deliveryFeePaise: DELIVERY_FEE_PAISE.toString(),
          },
        });
        return o.id;
      });
      return { orderId, replayed: false };
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        // lost a race on the idempotency key
        const r = await this.db.one<{ id: string }>(
          `SELECT id FROM orders WHERE "customerId"=$1 AND "idempotencyKey"=$2`,
          [customerId, idemKey],
        );
        if (r) return { orderId: r.id, replayed: true };
      }
      throw e;
    }
  }

  async getForCustomer(me: Principal, orderId: string) {
    const o = await this.db.one<{
      id: string;
      status: OrderStatus;
      paymentStatus: PaymentStatus;
      subtotalPaise: string;
      deliveryFeePaise: string;
      totalPaise: string;
      rxRequired: boolean;
      isSplitOrder: boolean;
      deliveryMode: string;
      createdAt: Date;
      prescriptionStatus: string | null;
      prescriptionReviewReason: string | null;
      paymentProvider: string | null;
      paymentProviderRef: string | null;
      paymentMethod: PaymentMethod;
      demoPaymentSimulationAllowed: boolean;
    }>(
      `SELECT o.id,o.status,o."paymentStatus",o."subtotalPaise"::text,o."deliveryFeePaise"::text,
              o."totalPaise"::text,o."rxRequired",o."isSplitOrder",o."deliveryMode",o."createdAt",
              rx.status AS "prescriptionStatus",
              CASE WHEN rx.status IN ('REJECTED','CLARIFICATION_REQUESTED')
                   THEN review.notes ELSE NULL END AS "prescriptionReviewReason",
              (SELECT provider FROM payments WHERE "orderId"=o.id ORDER BY "createdAt" DESC LIMIT 1) AS "paymentProvider",
              (SELECT "providerRef" FROM payments WHERE "orderId"=o.id ORDER BY "createdAt" DESC LIMIT 1) AS "paymentProviderRef",
              CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                   THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
              EXISTS (SELECT 1 FROM demo_record_registry r
                       WHERE r.dataset='medeasy-demo-v1' AND r."entityType"='orders'
                         AND r."entityId"=o.id AND r."fixtureKey" LIKE 'runtime-order:%')
                AS "demoPaymentSimulationAllowed"
         FROM orders o
         LEFT JOIN prescriptions rx ON rx.id=o."prescriptionId"
         LEFT JOIN LATERAL (
           SELECT pr.notes FROM prescription_reviews pr
            WHERE pr."prescriptionId"=rx.id
            ORDER BY pr."createdAt" DESC,pr.id DESC LIMIT 1
         ) review ON true
        WHERE o.id=$1 AND o."customerId"=$2`,
      [orderId, me.userId],
    );
    if (!o) throw notFound('Order not found');
    const items = await this.db.q<{
      itemId: string;
      fulfilmentId: string;
      medicineName: string;
      quantity: number;
      unitPricePaise: string;
      totalPaise: string;
      itemStatus: string;
      refundedPaise: string;
      demoFixtureKey: string | null;
    }>(
      `SELECT oi.id AS "itemId", oi."fulfilmentId", oi."medicineName", oi.quantity,
              oi."unitPricePaise"::text, oi."totalPaise"::text, oi."itemStatus",
              oi."refundedPaise"::text,
              demo_medicine."fixtureKey" AS "demoFixtureKey"
         FROM order_items oi
         JOIN fulfilment_orders f ON f.id=oi."fulfilmentId"
         JOIN pharmacy_listings l ON l.id=oi."listingId"
         LEFT JOIN demo_record_registry demo_medicine
           ON demo_medicine.dataset='medeasy-demo-v1'
          AND demo_medicine."entityType"='medicines'
          AND demo_medicine."entityId"=l."medicineId"
        WHERE oi."orderId"=$1 AND f.status <> 'REASSIGNED'`,
      [orderId],
    );
    const demoMedicineNames = new Map(
      DEMO_MEDICINES.map((medicine) => [medicine.key, medicine.name]),
    );
    const displayItems = items.map(({ demoFixtureKey, ...item }) => ({
      ...item,
      medicineName: (demoFixtureKey && demoMedicineNames.get(demoFixtureKey)) || item.medicineName,
    }));
    const events = await this.db.q(
      `SELECT "toStatus", "createdAt" FROM order_status_events WHERE "orderId"=$1 ORDER BY "createdAt"`,
      [orderId],
    );
    const paymentProof = await this.db.one<{
      id: string;
      status: string;
      mimeType: string;
      reviewNotes: string | null;
      createdAt: Date;
      reviewedAt: Date | null;
    }>(
      `SELECT id, status, "mimeType", "reviewNotes", "createdAt", "reviewedAt"
         FROM payment_proofs
        WHERE "orderId"=$1
        ORDER BY "createdAt" DESC
        LIMIT 1`,
      [orderId],
    ).catch(() => null);
    const fulfilments = await this.db.q(
      `SELECT f.id AS "fulfilmentId", f.status, f."medicineSubtotalPaise"::text,
              f."allocatedDeliveryFeePaise"::text, f."unavailableReason",
              f."rejectionReason", f."reassignedFromPharmacyId",
              p.name AS "pharmacyName", p.city, p.pincode,
              d.status AS "deliveryStatus",
              COALESCE((SELECT json_agg(json_build_object(
                  'itemId', oi.id,
                  'medicineName', oi."medicineName",
                  'quantity', oi.quantity,
                  'totalPaise', oi."totalPaise"::text,
                  'itemStatus', oi."itemStatus",
                  'refundedPaise', oi."refundedPaise"::text
                ))
                          FROM order_items oi WHERE oi."fulfilmentId"=f.id), '[]'::json) AS items
         FROM fulfilment_orders f
         JOIN pharmacies p ON p.id=f."pharmacyId"
         LEFT JOIN deliveries d ON d."fulfilmentId"=f.id
        WHERE f."orderId"=$1 AND f.status <> 'REASSIGNED'
        ORDER BY p.name`,
      [orderId],
    );
    const reassignments = await this.db.q(
      `SELECT fr.outcome, fr.reason, fr."createdAt",
              pf.name AS "fromPharmacyName", pt.name AS "toPharmacyName"
         FROM fulfilment_reassignments fr
         JOIN pharmacies pf ON pf.id=fr."fromPharmacyId"
         LEFT JOIN pharmacies pt ON pt.id=fr."toPharmacyId"
        WHERE fr."orderId"=$1
        ORDER BY fr."createdAt"`,
      [orderId],
    );
    const refunds = await this.db.q(
      `SELECT id, "fulfilmentId", "orderItemId", "refundType",
              "amountPaise"::text, "deliveryRefundPaise"::text,
              status, reason, "createdAt", "processedAt"
         FROM refunds
        WHERE "orderId"=$1
        ORDER BY "createdAt" DESC`,
      [orderId],
    );
    const upi = publicUpiConfig(this.env);
    return {
      ...o,
      upi,
      paymentProof,
      fulfilments,
      reassignments,
      refunds,
      items: displayItems,
      events,
    };
  }

  async listForCustomer(userId: string) {
    return this.db.q(
      `SELECT o.id,o.status,o."paymentStatus",o."totalPaise"::text,o."isSplitOrder",o."createdAt",
              CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                   THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
              rx.status AS "prescriptionStatus",
              CASE WHEN rx.status IN ('REJECTED','CLARIFICATION_REQUESTED')
                   THEN review.notes ELSE NULL END AS "prescriptionReviewReason"
         FROM orders o
         LEFT JOIN prescriptions rx ON rx.id=o."prescriptionId"
         LEFT JOIN LATERAL (
           SELECT pr.notes FROM prescription_reviews pr
            WHERE pr."prescriptionId"=rx.id
            ORDER BY pr."createdAt" DESC,pr.id DESC LIMIT 1
         ) review ON true
        WHERE o."customerId"=$1 ORDER BY o."createdAt" DESC LIMIT 50`,
      [userId],
    );
  }

  /** Cancels the entire parent order and every cancellable child fulfilment. */
  async cancelByCustomer(me: Principal, orderId: string) {
    await this.db.tx(async (c) => {
      const o = (
        await c.query<OrderRow>(`SELECT * FROM orders WHERE id=$1 AND "customerId"=$2 FOR UPDATE`, [
          orderId,
          me.userId,
        ])
      ).rows[0];
      if (!o) throw notFound('Order not found');
      const fs = (
        await c.query<{ id: string; status: FulfilmentStatus }>(
          `SELECT id, status FROM fulfilment_orders WHERE "orderId"=$1 AND status <> 'REASSIGNED' FOR UPDATE`,
          [orderId],
        )
      ).rows;
      const nonCancellable = fs.find(
        (f) => !CANCELLABLE_FULFILMENT_STATUSES.has(f.status) && f.status !== 'CANCELLED' && f.status !== 'UNAVAILABLE' && f.status !== 'REJECTED',
      );
      if (nonCancellable) {
        throw new AppError(
          409,
          'STATE_CONFLICT',
          'One or more fulfilments are already out for delivery or delivered and cannot be cancelled as a whole order',
        );
      }
      for (const f of fs) {
        if (CANCELLABLE_FULFILMENT_STATUSES.has(f.status)) {
          await this.transitionFulfilment(c, f.id, orderId, f.status, 'CANCELLED', me.userId, 'customer cancelled order');
          await c.query(
            `UPDATE fulfilment_orders SET "cancelledAt"=now(), "updatedAt"=now() WHERE id=$1`,
            [f.id],
          );
          await c.query(
            `UPDATE order_items SET "itemStatus"='CANCELLED' WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
            [f.id],
          );
        }
      }
      await this.transition(c, orderId, o.status, 'CANCELLED', me.userId, 'customer cancelled');
      await releaseOrderStock(c, orderId);
      if (o.paymentStatus === 'PAID') {
        await c.query(`UPDATE orders SET "paymentStatus"='REFUND_PENDING' WHERE id=$1`, [orderId]);
      }
      await audit(c, {
        actorId: me.userId,
        action: 'order.cancel',
        entityType: 'order',
        entityId: orderId,
      });
    });
  }

  /** Cancels ONLY a single fulfilment belonging to the customer's order without touching other legs. */
  async cancelFulfilmentByCustomer(me: Principal, orderId: string, fulfilmentId: string, reason = 'customer cancelled fulfilment') {
    return this.db.tx(async (c) => {
      const o = (
        await c.query<OrderRow>(`SELECT * FROM orders WHERE id=$1 AND "customerId"=$2 FOR UPDATE`, [
          orderId,
          me.userId,
        ])
      ).rows[0];
      if (!o) throw notFound('Order not found');
      const f = (
        await c.query<{
          id: string;
          status: FulfilmentStatus;
          medicineSubtotalPaise: string;
          allocatedDeliveryFeePaise: string;
        }>(
          `SELECT id, status, "medicineSubtotalPaise"::text, "allocatedDeliveryFeePaise"::text
             FROM fulfilment_orders WHERE id=$1 AND "orderId"=$2 FOR UPDATE`,
          [fulfilmentId, orderId],
        )
      ).rows[0];
      if (!f) throw notFound('Fulfilment not found');
      if (!CANCELLABLE_FULFILMENT_STATUSES.has(f.status)) {
        throw new AppError(
          409,
          'STATE_CONFLICT',
          `Fulfilment in state ${f.status} can no longer be cancelled`,
        );
      }

      const activeSub = (
        await c.query<{ subtotal: string }>(
          `SELECT COALESCE(sum("totalPaise"),0)::text AS subtotal
             FROM order_items WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
          [fulfilmentId],
        )
      ).rows[0].subtotal;

      await this.transitionFulfilment(c, fulfilmentId, orderId, f.status, 'CANCELLED', me.userId, reason);
      await c.query(
        `UPDATE fulfilment_orders SET "cancelledAt"=now(), "updatedAt"=now() WHERE id=$1`,
        [fulfilmentId],
      );
      await c.query(
        `UPDATE order_items SET "itemStatus"='CANCELLED' WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
        [fulfilmentId],
      );
      const released = await releaseFulfilmentStock(c, fulfilmentId);
      const parentStatus = await this.syncParentOrderStatus(c, orderId, me.userId, reason);

      // Compute exact refundable amount (active medicines + allocated delivery fee since not dispatched).
      const medRefund = BigInt(activeSub);
      const delRefund = BigInt(f.allocatedDeliveryFeePaise);
      const totalRefund = medRefund + delRefund;
      let refundId: string | null = null;
      if (o.paymentStatus === 'PAID' && totalRefund > 0n) {
        const pay = (
          await c.query<{ id: string }>(
            `SELECT id FROM payments WHERE "orderId"=$1 AND status='PAID' ORDER BY "createdAt" DESC LIMIT 1`,
            [orderId],
          )
        ).rows[0];
        if (pay) {
          const idem = `cancel_fulfilment_${fulfilmentId}`;
          const existing = (
            await c.query<{ id: string }>(`SELECT id FROM refunds WHERE "idempotencyKey"=$1`, [idem])
          ).rows[0];
          if (existing) {
            refundId = existing.id;
          } else {
            refundId = (
              await c.query<{ id: string }>(
                `INSERT INTO refunds ("paymentId","orderId","fulfilmentId","refundType","amountPaise","deliveryRefundPaise","requestedById",reason,"idempotencyKey")
                 VALUES ($1,$2,$3,'FULFILMENT',$4,$5,$6,$7,$8) RETURNING id`,
                [pay.id, orderId, fulfilmentId, totalRefund.toString(), delRefund.toString(), me.userId, reason.slice(0, 300), idem],
              )
            ).rows[0].id;
          }
          await c.query(`UPDATE orders SET "paymentStatus"='REFUND_PENDING' WHERE id=$1 AND "paymentStatus"='PAID'`, [orderId]);
        }
      }

      await audit(c, {
        actorId: me.userId,
        action: 'fulfilment.cancel',
        entityType: 'fulfilment',
        entityId: fulfilmentId,
        meta: { orderId, released, refundId, refundAmountPaise: totalRefund.toString(), parentStatus },
      });
      return { cancelled: true, fulfilmentId, parentStatus, refundId, refundAmountPaise: totalRefund.toString() };
    });
  }

  /** Cancels ONLY a single order item belonging to the customer's order. */
  async cancelItemByCustomer(me: Principal, orderId: string, itemId: string, reason = 'customer cancelled item') {
    return this.db.tx(async (c) => {
      const o = (
        await c.query<OrderRow>(`SELECT * FROM orders WHERE id=$1 AND "customerId"=$2 FOR UPDATE`, [
          orderId,
          me.userId,
        ])
      ).rows[0];
      if (!o) throw notFound('Order not found');
      const it = (
        await c.query<{
          id: string;
          fulfilmentId: string;
          totalPaise: string;
          itemStatus: string;
          fulfilmentStatus: FulfilmentStatus;
          allocatedDeliveryFeePaise: string;
        }>(
          `SELECT oi.id, oi."fulfilmentId", oi."totalPaise"::text, oi."itemStatus",
                  f.status AS "fulfilmentStatus", f."allocatedDeliveryFeePaise"::text
             FROM order_items oi JOIN fulfilment_orders f ON f.id=oi."fulfilmentId"
            WHERE oi.id=$1 AND oi."orderId"=$2 FOR UPDATE OF oi, f`,
          [itemId, orderId],
        )
      ).rows[0];
      if (!it) throw notFound('Order item not found');
      if (it.itemStatus !== 'ACTIVE') {
        throw new AppError(409, 'STATE_CONFLICT', `Item is already ${it.itemStatus}`);
      }
      if (!CANCELLABLE_FULFILMENT_STATUSES.has(it.fulfilmentStatus)) {
        throw new AppError(
          409,
          'STATE_CONFLICT',
          `Item cannot be cancelled once its fulfilment is ${it.fulfilmentStatus}`,
        );
      }

      await c.query(`UPDATE order_items SET "itemStatus"='CANCELLED' WHERE id=$1`, [itemId]);
      await releaseOrderItemStock(c, itemId);

      // Recompute active remaining subtotal for this fulfilment.
      const rem = (
        await c.query<{ cnt: number; subtotal: string }>(
          `SELECT count(*)::int AS cnt, COALESCE(sum("totalPaise"),0)::text AS subtotal
             FROM order_items WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
          [it.fulfilmentId],
        )
      ).rows[0];
      await c.query(
        `UPDATE fulfilment_orders SET "medicineSubtotalPaise"=$2, "updatedAt"=now() WHERE id=$1`,
        [it.fulfilmentId, rem.subtotal],
      );

      let delRefund = 0n;
      if (rem.cnt === 0) {
        delRefund = BigInt(it.allocatedDeliveryFeePaise);
        await this.transitionFulfilment(
          c,
          it.fulfilmentId,
          orderId,
          it.fulfilmentStatus,
          'CANCELLED',
          me.userId,
          'last item in fulfilment cancelled',
        );
        await c.query(`UPDATE fulfilment_orders SET "cancelledAt"=now() WHERE id=$1`, [it.fulfilmentId]);
      }
      const parentStatus = await this.syncParentOrderStatus(c, orderId, me.userId, reason);

      const refundTotal = BigInt(it.totalPaise) + delRefund;
      let refundId: string | null = null;
      if (o.paymentStatus === 'PAID' && refundTotal > 0n) {
        const pay = (
          await c.query<{ id: string }>(
            `SELECT id FROM payments WHERE "orderId"=$1 AND status='PAID' ORDER BY "createdAt" DESC LIMIT 1`,
            [orderId],
          )
        ).rows[0];
        if (pay) {
          const idem = `cancel_item_${itemId}`;
          const existing = (
            await c.query<{ id: string }>(`SELECT id FROM refunds WHERE "idempotencyKey"=$1`, [idem])
          ).rows[0];
          if (existing) {
            refundId = existing.id;
          } else {
            refundId = (
              await c.query<{ id: string }>(
                `INSERT INTO refunds ("paymentId","orderId","fulfilmentId","orderItemId","refundType","amountPaise","deliveryRefundPaise","requestedById",reason,"idempotencyKey")
                 VALUES ($1,$2,$3,$4,'ITEM',$5,$6,$7,$8,$9) RETURNING id`,
                [
                  pay.id,
                  orderId,
                  it.fulfilmentId,
                  itemId,
                  refundTotal.toString(),
                  delRefund.toString(),
                  me.userId,
                  reason.slice(0, 300),
                  idem,
                ],
              )
            ).rows[0].id;
          }
          await c.query(`UPDATE orders SET "paymentStatus"='REFUND_PENDING' WHERE id=$1 AND "paymentStatus"='PAID'`, [orderId]);
        }
      }

      await audit(c, {
        actorId: me.userId,
        action: 'order_item.cancel',
        entityType: 'order_item',
        entityId: itemId,
        meta: { orderId, fulfilmentId: it.fulfilmentId, refundId, refundAmountPaise: refundTotal.toString() },
      });
      return { cancelled: true, itemId, fulfilmentId: it.fulfilmentId, parentStatus, refundId, refundAmountPaise: refundTotal.toString() };
    });
  }

  // ---------- Pharmacy side (strictly scoped to me.pharmacyIds) ----------
  private async fulfilmentFor(
    c: Tx | Db,
    me: Principal,
    orderId: string,
    fulfilmentId?: string,
  ) {
    const sql = `SELECT f.id AS "fulfilmentId", f."pharmacyId", p."verificationStatus",
                        o.id AS "orderId", o.status AS "orderStatus", f.status,
                        o."paymentStatus", o."rxRequired", o."prescriptionId",
                        f."medicineSubtotalPaise"::text,
                        f."allocatedDeliveryFeePaise"::text,
                        f."deliverySubsidyPaise"::text
                   FROM fulfilment_orders f
                   JOIN orders o ON o.id=f."orderId"
                   JOIN pharmacies p ON p.id=f."pharmacyId"
                  WHERE o.id=$1
                    AND f."pharmacyId" = ANY($2::uuid[])
                    AND ($3::uuid IS NULL OR f.id=$3)
                    AND f.status <> 'REASSIGNED'`;
    const rows =
      'pool' in c
        ? await c.q<FRow>(sql, [orderId, me.pharmacyIds, fulfilmentId ?? null])
        : (await c.query<FRow>(sql + ' FOR UPDATE OF o, f', [orderId, me.pharmacyIds, fulfilmentId ?? null])).rows;
    if (!rows[0]) throw notFound('Order not found');
    return rows[0];
  }

  /**
   * Lists ONLY fulfilments belonging to the caller's pharmacies.
   * Returns fulfilment-scoped subtotal (`medicineSubtotalPaise`), allocated items,
   * allocated delivery share, and customer delivery details — never another pharmacy's data.
   */
  async listForPharmacy(me: Principal) {
    return this.db.q(
      `SELECT o.id, o.id AS "orderId", f.id AS "fulfilmentId",
              f.status AS "fulfilmentStatus", f.status,
              o."paymentStatus",
              f."medicineSubtotalPaise"::text,
              f."medicineSubtotalPaise"::text AS "totalPaise",
              f."allocatedDeliveryFeePaise"::text,
              o."isSplitOrder", o."rxRequired", o."createdAt",
              CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                   THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
              rx.status AS "prescriptionStatus",
              CASE WHEN rx.status IN ('REJECTED','CLARIFICATION_REQUESTED')
                   THEN review.notes ELSE NULL END AS "prescriptionReviewReason",
              d.status AS "deliveryStatus",
              d."partnerId" AS "deliveryPartnerId",
              partner."fullName" AS "deliveryPartnerName",
              json_build_object(
                'line1', oa.line1,
                'line2', oa.line2,
                'city', oa.city,
                'state', oa.state,
                'pincode', oa.pincode
              ) AS "customerAddress",
              COALESCE((SELECT json_agg(json_build_object(
                  'itemId', oi.id,
                  'medicineName', oi."medicineName",
                  'quantity', oi.quantity,
                  'unitPricePaise', oi."unitPricePaise"::text,
                  'totalPaise', oi."totalPaise"::text,
                  'itemStatus', oi."itemStatus"
                ) ORDER BY oi."medicineName")
                          FROM order_items oi
                         WHERE oi."fulfilmentId"=f.id AND oi."itemStatus"<>'REASSIGNED'), '[]'::json) AS items
         FROM fulfilment_orders f
         JOIN orders o ON o.id=f."orderId"
         LEFT JOIN order_addresses oa ON oa."orderId"=o.id
         LEFT JOIN deliveries d ON d."fulfilmentId"=f.id
         LEFT JOIN users partner ON partner.id=d."partnerId"
         LEFT JOIN prescriptions rx ON rx.id=o."prescriptionId"
         LEFT JOIN LATERAL (
           SELECT pr.notes FROM prescription_reviews pr
            WHERE pr."prescriptionId"=rx.id
            ORDER BY pr."createdAt" DESC,pr.id DESC LIMIT 1
         ) review ON true
        WHERE f."pharmacyId" = ANY($1::uuid[])
        ORDER BY o."createdAt" DESC, f.id LIMIT 100`,
      [me.pharmacyIds],
    );
  }

  /**
   * Independent per-fulfilment accept/reject decision.
   * On REJECT, releases ONLY this pharmacy's stock and attempts transactional reassignment to
   * another eligible VERIFIED pharmacy serving the customer's PIN code. If none can cover it,
   * marks affected items UNAVAILABLE while leaving all other fulfilments untouched!
   */
  async pharmacyDecision(
    me: Principal,
    orderId: string,
    decision: 'ACCEPT' | 'REJECT',
    existingTx?: Tx,
    fulfilmentId?: string,
    rejectionReason?: string,
  ): Promise<{ outcome: string; reassignedToPharmacyId?: string; newFulfilmentId?: string }> {
    const run = async (c: Tx) => {
      const f = await this.fulfilmentFor(c, me, orderId, fulfilmentId);
      if (decision === 'ACCEPT') {
        const isCod = !!(
          await c.query(`SELECT 1 FROM payments WHERE "orderId"=$1 AND provider='cod' LIMIT 1`, [
            orderId,
          ])
        ).rows[0];
        const paymentMethod: PaymentMethod = isCod ? 'COD' : 'UPI';
        const rxApproved =
          !f.rxRequired ||
          !!(
            await c.query(`SELECT 1 FROM prescriptions WHERE id=$1 AND status='APPROVED'`, [
              f.prescriptionId,
            ])
          ).rows[0];
        if (
          !canPharmacyAccept({
            payment: f.paymentStatus,
            paymentMethod,
            rxRequired: f.rxRequired,
            rxApproved,
            pharmacyVerified: f.verificationStatus === 'VERIFIED',
          })
        )
          throw new AppError(
            409,
            'CANNOT_ACCEPT',
            'Order cannot be accepted yet (payment, prescription review or pharmacy verification pending)',
          );

        await this.transitionFulfilment(c, f.fulfilmentId, orderId, f.status, 'ACCEPTED', me.userId, 'pharmacy accepted');
        await c.query(
          `UPDATE fulfilment_orders SET "acceptedAt"=now(), "acceptedById"=$2, "updatedAt"=now() WHERE id=$1`,
          [f.fulfilmentId, me.userId],
        );
        await c.query(
          `INSERT INTO deliveries ("fulfilmentId","assignedAt") VALUES ($1,NULL) ON CONFLICT ("fulfilmentId") DO NOTHING`,
          [f.fulfilmentId],
        );
        await this.syncParentOrderStatus(c, orderId, me.userId, 'pharmacy accepted fulfilment');
        await audit(c, {
          actorId: me.userId,
          action: 'order.accept',
          entityType: 'fulfilment',
          entityId: f.fulfilmentId,
          pharmacyId: f.pharmacyId,
          meta: { orderId },
        });
        return { outcome: 'ACCEPTED' };
      }

      // ── REJECT path (per-fulfilment only, never cancels sibling fulfilments!) ──
      const reason = (rejectionReason ?? 'Rejected by pharmacy').trim().slice(0, 240);
      await this.transitionFulfilment(c, f.fulfilmentId, orderId, f.status, 'REJECTED', me.userId, reason);
      await c.query(
        `UPDATE fulfilment_orders SET "rejectionReason"=$2, "updatedAt"=now() WHERE id=$1`,
        [f.fulfilmentId, reason],
      );
      await releaseFulfilmentStock(c, f.fulfilmentId);

      // Load active items belonging ONLY to this rejected fulfilment.
      const rejectedItems = (
        await c.query<{
          id: string;
          medicineId: string;
          medicineName: string;
          quantity: number;
          unitPricePaise: string;
          totalPaise: string;
        }>(
          `SELECT oi.id, COALESCE(oi."medicineId", l."medicineId") AS "medicineId",
                  oi."medicineName", oi.quantity, oi."unitPricePaise"::text, oi."totalPaise"::text
             FROM order_items oi
             JOIN pharmacy_listings l ON l.id=oi."listingId"
            WHERE oi."fulfilmentId"=$1 AND oi."itemStatus"='ACTIVE'`,
          [f.fulfilmentId],
        )
      ).rows;

      const addr = (
        await c.query<{ pincode: string }>(`SELECT pincode FROM order_addresses WHERE "orderId"=$1`, [orderId])
      ).rows[0];

      // Exclude pharmacies that already rejected/were reassigned on this order for audit safety.
      const excluded = (
        await c.query<{ pharmacyId: string }>(
          `SELECT "pharmacyId" FROM fulfilment_orders WHERE "orderId"=$1 AND status IN ('REJECTED','REASSIGNED','UNAVAILABLE')`,
          [orderId],
        )
      ).rows.map((r) => r.pharmacyId);
      const excludedSet = new Set(excluded);

      // Search for a single verified eligible replacement pharmacy serving the customer's PIN with full stock.
      const medIds = rejectedItems.map((i) => i.medicineId);
      const candidateRows = addr && medIds.length > 0
        ? (
            await c.query<{
              pharmacyId: string;
              listingId: string;
              medicineId: string;
              pricePaise: string;
              available: number;
            }>(
              `SELECT p.id AS "pharmacyId", l.id AS "listingId", l."medicineId",
                      l."pricePaise"::text,
                      COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved")
                                  FROM inventory_batches b
                                 WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date),0)::int AS available
                 FROM pharmacy_listings l
                 JOIN pharmacies p ON p.id=l."pharmacyId"
                WHERE l."medicineId"=ANY($1::uuid[])
                  AND l.active AND p."verificationStatus"='VERIFIED'
                  AND $2 = ANY(p."servicePincodes")
                  AND NOT (p.id = ANY($3::uuid[]))`,
              [medIds, addr.pincode, Array.from(excludedSet)],
            )
          ).rows
        : [];

      // Group candidates by pharmacy and choose lowest-cost pharmacy that can fulfil ALL rejected items.
      const byPharm = new Map<string, Map<string, typeof candidateRows[number]>>();
      for (const row of candidateRows) {
        const m = byPharm.get(row.pharmacyId) ?? new Map();
        const prev = m.get(row.medicineId);
        if (!prev || BigInt(row.pricePaise) < BigInt(prev.pricePaise)) {
          m.set(row.medicineId, row);
        }
        byPharm.set(row.pharmacyId, m);
      }

      let bestPharm: { pharmacyId: string; totalPaise: bigint; picks: Array<{ item: typeof rejectedItems[number]; listing: typeof candidateRows[number] }> } | null = null;
      for (const [pharmId, listingMap] of byPharm.entries()) {
        const picks: Array<{ item: typeof rejectedItems[number]; listing: typeof candidateRows[number] }> = [];
        let total = 0n;
        let coversAll = true;
        for (const item of rejectedItems) {
          const l = listingMap.get(item.medicineId);
          if (!l || l.available < item.quantity) {
            coversAll = false;
            break;
          }
          total += BigInt(l.pricePaise) * BigInt(item.quantity);
          picks.push({ item, listing: l });
        }
        if (!coversAll) continue;
        if (
          !bestPharm ||
          total < bestPharm.totalPaise ||
          (total === bestPharm.totalPaise && pharmId < bestPharm.pharmacyId)
        ) {
          bestPharm = { pharmacyId: pharmId, totalPaise: total, picks };
        }
      }

      if (bestPharm) {
        // Reserve replacement stock transactionally. Toggle narrow bypass ONLY for inserting the
        // cross-pharmacy replacement fulfilment row after caller ownership of the rejected row is verified.
        await c.query(`SELECT set_config('app.bypass_rls', 'true', true)`);
        const newSubtotal = bestPharm.picks.reduce(
          (s, p) => s + BigInt(p.listing.pricePaise) * BigInt(p.item.quantity),
          0n,
        );
        const rxApproved =
          !f.rxRequired ||
          !!(
            await c.query(`SELECT 1 FROM prescriptions WHERE id=$1 AND status='APPROVED'`, [
              f.prescriptionId,
            ])
          ).rows[0];
        const nextStatus: FulfilmentStatus =
          f.rxRequired && !rxApproved ? 'AWAITING_PRESCRIPTION_REVIEW' : 'AWAITING_PHARMACY';

        const newF = (
          await c.query<{ id: string }>(
            `INSERT INTO fulfilment_orders
               ("orderId","pharmacyId",status,"medicineSubtotalPaise","allocatedDeliveryFeePaise","deliverySubsidyPaise","reassignedFromPharmacyId","reassignedFromFulfilmentId")
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [
              orderId,
              bestPharm.pharmacyId,
              nextStatus,
              newSubtotal.toString(),
              f.allocatedDeliveryFeePaise,
              f.deliverySubsidyPaise,
              f.pharmacyId,
              f.fulfilmentId,
            ],
          )
        ).rows[0];

        for (const p of bestPharm.picks) {
          const newLineTotal = (BigInt(p.listing.pricePaise) * BigInt(p.item.quantity)).toString();
          const newItem = (
            await c.query<{ id: string }>(
              `INSERT INTO order_items ("orderId","fulfilmentId","listingId","medicineId","medicineName",quantity,"unitPricePaise","totalPaise","itemStatus")
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE') RETURNING id`,
              [
                orderId,
                newF.id,
                p.listing.listingId,
                p.item.medicineId,
                p.item.medicineName,
                p.item.quantity,
                p.listing.pricePaise,
                newLineTotal,
              ],
            )
          ).rows[0];
          await reserveStock(c, p.listing.listingId, p.item.quantity, newItem.id);
        }

        // Transition old rejected fulfilment -> REASSIGNED and zero its delivery fee allocation so sum stays exact!
        await this.transitionFulfilment(
          c,
          f.fulfilmentId,
          orderId,
          'REJECTED',
          'REASSIGNED',
          me.userId,
          `reassigned to pharmacy ${bestPharm.pharmacyId}`,
        );
        await c.query(
          `UPDATE fulfilment_orders SET "allocatedDeliveryFeePaise"=0, "deliverySubsidyPaise"=0, "updatedAt"=now() WHERE id=$1`,
          [f.fulfilmentId],
        );
        await c.query(
          `UPDATE order_items SET "itemStatus"='REASSIGNED' WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
          [f.fulfilmentId],
        );
        await c.query(
          `INSERT INTO fulfilment_status_events ("fulfilmentId","orderId","toStatus","actorId",note)
           VALUES ($1,$2,$3,$4,$5)`,
          [newF.id, orderId, nextStatus, me.userId, `reassigned from pharmacy ${f.pharmacyId}`],
        );
        await c.query(
          `INSERT INTO fulfilment_reassignments ("orderId","fromFulfilmentId","fromPharmacyId","toFulfilmentId","toPharmacyId",outcome,reason,"actorId")
           VALUES ($1,$2,$3,$4,$5,'REASSIGNED',$6,$7)`,
          [orderId, f.fulfilmentId, f.pharmacyId, newF.id, bestPharm.pharmacyId, reason, me.userId],
        );
        await this.syncParentOrderStatus(c, orderId, me.userId, 'fulfilment reassigned');
        await c.query(`SELECT set_config('app.bypass_rls', 'false', true)`);
        await audit(c, {
          actorId: me.userId,
          action: 'fulfilment.reassigned',
          entityType: 'fulfilment',
          entityId: f.fulfilmentId,
          pharmacyId: f.pharmacyId,
          meta: { orderId, toFulfilmentId: newF.id, toPharmacyId: bestPharm.pharmacyId },
        });
        return {
          outcome: 'REASSIGNED',
          reassignedToPharmacyId: bestPharm.pharmacyId,
          newFulfilmentId: newF.id,
        };
      }

      // No eligible replacement pharmacy found -> explicitly mark affected items UNAVAILABLE.
      await this.transitionFulfilment(
        c,
        f.fulfilmentId,
        orderId,
        'REJECTED',
        'UNAVAILABLE',
        me.userId,
        'no replacement pharmacy available',
      );
      await c.query(
        `UPDATE fulfilment_orders
            SET "unavailableAt"=now(), "unavailableReason"=$2, "updatedAt"=now()
          WHERE id=$1`,
        [f.fulfilmentId, 'No other verified pharmacy serving your PIN code has stock for these items'],
      );
      await c.query(
        `UPDATE order_items SET "itemStatus"='UNAVAILABLE' WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
        [f.fulfilmentId],
      );
      await c.query(
        `INSERT INTO fulfilment_reassignments ("orderId","fromFulfilmentId","fromPharmacyId",outcome,reason,"actorId")
         VALUES ($1,$2,$3,'UNAVAILABLE',$4,$5)`,
        [orderId, f.fulfilmentId, f.pharmacyId, reason, me.userId],
      );

      // If parent was already PAID, create a partial refund request for the unavailable fulfilment only!
      if (f.paymentStatus === 'PAID') {
        const medRefund = rejectedItems.reduce((s, i) => s + BigInt(i.totalPaise), 0n);
        const delRefund = BigInt(f.allocatedDeliveryFeePaise);
        const totalRefund = medRefund + delRefund;
        if (totalRefund > 0n) {
          const pay = (
            await c.query<{ id: string }>(
              `SELECT id FROM payments WHERE "orderId"=$1 AND status='PAID' ORDER BY "createdAt" DESC LIMIT 1`,
              [orderId],
            )
          ).rows[0];
          if (pay) {
            const idem = `unavailable_fulfilment_${f.fulfilmentId}`;
            await c.query(
              `INSERT INTO refunds ("paymentId","orderId","fulfilmentId","refundType","amountPaise","deliveryRefundPaise","requestedById",reason,"idempotencyKey")
               VALUES ($1,$2,$3,'FULFILMENT',$4,$5,$6,$7,$8)
               ON CONFLICT ("idempotencyKey") DO NOTHING`,
              [
                pay.id,
                orderId,
                f.fulfilmentId,
                totalRefund.toString(),
                delRefund.toString(),
                me.userId,
                'Rejected by pharmacy with no replacement available',
                idem,
              ],
            );
            await c.query(`UPDATE orders SET "paymentStatus"='REFUND_PENDING' WHERE id=$1 AND "paymentStatus"='PAID'`, [orderId]);
          }
        }
      }

      await this.syncParentOrderStatus(c, orderId, me.userId, 'fulfilment unavailable after rejection');
      await audit(c, {
        actorId: me.userId,
        action: 'fulfilment.unavailable',
        entityType: 'fulfilment',
        entityId: f.fulfilmentId,
        pharmacyId: f.pharmacyId,
        meta: { orderId },
      });
      return { outcome: 'UNAVAILABLE' };
    };
    if (existingTx) return run(existingTx);
    return this.db.tx(run);
  }

  async pharmacyAdvance(
    me: Principal,
    orderId: string,
    to: 'PREPARING' | 'READY_FOR_DISPATCH',
    fulfilmentId?: string,
  ) {
    await this.db.tx(async (c) => {
      const f = await this.fulfilmentFor(c, me, orderId, fulfilmentId);
      if (f.verificationStatus !== 'VERIFIED') throw forbidden('Pharmacy is not verified');
      await this.transitionFulfilment(c, f.fulfilmentId, orderId, f.status, to, me.userId);
      await this.syncParentOrderStatus(c, orderId, me.userId, `fulfilment moved to ${to}`);
      await audit(c, {
        actorId: me.userId,
        action: `order.${to.toLowerCase()}`,
        entityType: 'fulfilment',
        entityId: f.fulfilmentId,
        pharmacyId: f.pharmacyId,
        meta: { orderId },
      });
    });
  }

  // ---------- Delivery (strictly per-fulfilment & assigned rider!) ----------
  async deliveryUpdate(
    me: Principal,
    orderId: string,
    to: 'OUT_FOR_DELIVERY' | 'DELIVERED',
    proofNote?: string,
    codCollected?: boolean,
    fulfilmentId?: string,
  ) {
    if (to === 'DELIVERED' && !proofNote?.trim())
      throw badRequest('DELIVERY_PROOF_REQUIRED', 'A delivery proof note is required');
    await this.db.tx(async (c) => {
      const d = (
        await c.query<{
          deliveryId: string;
          fid: string;
          pharmacyId: string;
          fulfilmentStatus: FulfilmentStatus;
          orderStatus: OrderStatus;
          paymentStatus: PaymentStatus;
          totalPaise: string;
          allocatedDeliveryFeePaise: string;
          deliverySubsidyPaise: string;
          rxRequired: boolean;
          prescriptionId: string | null;
        }>(
          `SELECT d.id AS "deliveryId", f.id AS fid, f."pharmacyId",
                  f.status AS "fulfilmentStatus", o.status AS "orderStatus",
                  o."paymentStatus", o."totalPaise"::text,
                  f."allocatedDeliveryFeePaise"::text, f."deliverySubsidyPaise"::text,
                  o."rxRequired", o."prescriptionId"
             FROM deliveries d
             JOIN fulfilment_orders f ON f.id=d."fulfilmentId"
             JOIN orders o ON o.id=f."orderId"
            WHERE o.id=$1 AND d."partnerId"=$2
              AND ($3::uuid IS NULL OR f.id=$3)
              AND f.status <> 'REASSIGNED'
            FOR UPDATE OF o, f, d`,
          [orderId, me.userId, fulfilmentId ?? null],
        )
      ).rows[0];
      if (!d) throw notFound('Delivery not found');

      if (to === 'OUT_FOR_DELIVERY') {
        if (
          d.rxRequired &&
          !(
            await c.query(`SELECT 1 FROM prescriptions WHERE id=$1 AND status='APPROVED'`, [
              d.prescriptionId,
            ])
          ).rows[0]
        )
          throw new AppError(
            409,
            'RX_NOT_APPROVED',
            'Prescription review is required before dispatch',
          );
        await this.transitionFulfilment(c, d.fid, orderId, d.fulfilmentStatus, 'OUT_FOR_DELIVERY', me.userId, 'picked up');
        await consumeFulfilmentStock(c, d.fid);
        await c.query(`UPDATE deliveries SET status='PICKED_UP', "pickedUpAt"=now() WHERE id=$1`, [d.deliveryId]);
        await this.syncParentOrderStatus(c, orderId, me.userId, 'fulfilment picked up');
      } else {
        await this.transitionFulfilment(c, d.fid, orderId, d.fulfilmentStatus, 'DELIVERED', me.userId, 'delivered');
        await c.query(
          `UPDATE deliveries SET status='DELIVERED', "deliveredAt"=now(), "proofNote"=$2 WHERE id=$1`,
          [d.deliveryId, (proofNote ?? '').slice(0, 300) || null],
        );

        // Accrue immutable pharmacy settlement (95% of THIS fulfilment's ACTIVE medicine subtotal)
        // and separate delivery partner payout (from THIS fulfilment's ALLOCATED delivery fee + explicit subsidy).
        await SettlementsService.accrueForDeliveredFulfilment(c, {
          orderId,
          fulfilmentId: d.fid,
          pharmacyId: d.pharmacyId,
          deliveryId: d.deliveryId,
          partnerId: me.userId,
          deliveryFeePaise: d.allocatedDeliveryFeePaise,
          subsidyPaise: d.deliverySubsidyPaise,
        });

        const parentStatus = await this.syncParentOrderStatus(c, orderId, me.userId, 'fulfilment delivered');

        // Mark COD payment PAID only once the entire parent order has reached DELIVERED.
        if (codCollected && d.paymentStatus === 'PENDING' && parentStatus === 'DELIVERED') {
          const codPay = (
            await c.query<{ id: string; amountPaise: string }>(
              `UPDATE payments SET status='PAID'
                WHERE "orderId"=$1 AND provider='cod' AND status='PENDING'
                RETURNING id, "amountPaise"::text`,
              [orderId],
            )
          ).rows[0];
          if (codPay) {
            await c.query(`UPDATE orders SET "paymentStatus"='PAID' WHERE id=$1`, [orderId]);
            await c.query(
              `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
               VALUES ($1,'PAYMENT_CAPTURED',$2,$3)`,
              [orderId, codPay.amountPaise, `COD collected (final delivery by partner ${me.userId})`],
            );
          }
        }
      }
      await audit(c, {
        actorId: me.userId,
        action: `delivery.${to.toLowerCase()}`,
        entityType: 'fulfilment',
        entityId: d.fid,
        meta: {
          orderId,
          ...(to === 'DELIVERED' && codCollected ? { codCollected: true } : {}),
        },
      });
    });
  }

  /**
   * Safely expires stale PENDING_PAYMENT orders older than `maxAgeMinutes`, releasing their
   * reserved inventory. Never expires orders that have a payment screenshot awaiting pharmacist
   * review (`payment_proofs.status = 'PENDING_VERIFICATION'`).
   */
  async expireStalePendingOrders(maxAgeMinutes: number): Promise<{ expiredCount: number; orderIds: string[] }> {
    const mins = Math.max(5, Math.min(1440, Math.floor(maxAgeMinutes)));
    return this.db.withTenantContext({ bypassRls: true }, async (c) => {
      const stale = (
        await c.query<{ id: string; customerId: string }>(
          `SELECT o.id, o."customerId"
             FROM orders o
            WHERE o.status = 'PENDING_PAYMENT'
              AND o."createdAt" < now() - ($1 || ' minutes')::interval
              AND NOT EXISTS (
                SELECT 1 FROM payment_proofs pp
                 WHERE pp."orderId" = o.id AND pp.status = 'PENDING_VERIFICATION'
              )
              AND NOT EXISTS (
                SELECT 1 FROM demo_record_registry r
                 WHERE r.dataset = 'medeasy-demo-v1' AND r."entityType" = 'orders'
                   AND r."entityId" = o.id AND r."fixtureKey" NOT LIKE 'runtime-order:%'
              )
            ORDER BY o."createdAt" ASC
            LIMIT 50
            FOR UPDATE OF o SKIP LOCKED`,
          [String(mins)],
        )
      ).rows;

      const orderIds: string[] = [];
      for (const ord of stale) {
        const fs = (
          await c.query<{ id: string; status: FulfilmentStatus }>(
            `SELECT id, status FROM fulfilment_orders WHERE "orderId"=$1 AND status='PENDING' FOR UPDATE`,
            [ord.id],
          )
        ).rows;
        for (const f of fs) {
          await this.transitionFulfilment(
            c,
            f.id,
            ord.id,
            f.status,
            'CANCELLED',
            null,
            `expired after ${mins} min awaiting payment`,
          );
          await c.query(`UPDATE fulfilment_orders SET "cancelledAt"=now() WHERE id=$1`, [f.id]);
        }
        await this.transition(
          c,
          ord.id,
          'PENDING_PAYMENT',
          'CANCELLED',
          null,
          `stale pending payment expired (${mins} min)`,
        );
        await c.query(`UPDATE orders SET "expiredAt"=now() WHERE id=$1`, [ord.id]);
        await releaseOrderStock(c, ord.id);
        await c.query(
          `INSERT INTO order_notifications ("orderId","userId",channel,"eventKey",message,status,attempts,"sentAt")
           VALUES ($1,$2,'IN_APP','order.expired',$3,'SENT',1,now())`,
          [
            ord.id,
            ord.customerId,
            `Order #${ord.id.slice(0, 8).toUpperCase()} expired after ${mins} minutes awaiting payment. Reserved stock was released.`,
          ],
        );
        await audit(c, {
          action: 'order.expired',
          entityType: 'order',
          entityId: ord.id,
          meta: { maxAgeMinutes: mins },
        });
        orderIds.push(ord.id);
      }
      return { expiredCount: orderIds.length, orderIds };
    });
  }

  /** Records a failed delivery attempt without falsely marking DELIVERED or collecting COD. */
  async reportFailedDelivery(
    me: Principal,
    orderId: string,
    reason: string,
    fulfilmentId?: string,
  ) {
    const cleanReason = reason.trim().slice(0, 300);
    if (cleanReason.length < 3) {
      throw badRequest('VALIDATION_ERROR', 'Provide a brief reason for the failed delivery attempt');
    }
    return this.db.tx(async (c) => {
      const d = (
        await c.query<{ deliveryId: string; fid: string; status: string }>(
          `SELECT d.id AS "deliveryId", f.id AS fid, f.status
             FROM deliveries d
             JOIN fulfilment_orders f ON f.id=d."fulfilmentId"
            WHERE f."orderId"=$1 AND d."partnerId"=$2
              AND ($3::uuid IS NULL OR f.id=$3)
              AND f.status IN ('READY_FOR_DISPATCH','OUT_FOR_DELIVERY')
            FOR UPDATE OF d, f`,
          [orderId, me.userId, fulfilmentId ?? null],
        )
      ).rows[0];
      if (!d) throw notFound('Active assigned delivery not found');
      const updated = (
        await c.query<{ attemptCount: number }>(
          `UPDATE deliveries
              SET "failureReason"=$2, "failedAt"=now(), "attemptCount"="attemptCount"+1
            WHERE id=$1
          RETURNING "attemptCount"`,
          [d.deliveryId, cleanReason],
        )
      ).rows[0];
      await c.query(
        `INSERT INTO fulfilment_status_events ("fulfilmentId","orderId","fromStatus","toStatus","actorId",note)
         VALUES ($1,$2,$3,$3,$4,$5)`,
        [d.fid, orderId, d.status, me.userId, `Delivery attempt #${updated.attemptCount} failed: ${cleanReason}`],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'delivery.attempt_failed',
        entityType: 'fulfilment',
        entityId: d.fid,
        meta: { orderId, attemptCount: updated.attemptCount, reason: cleanReason },
      });
      return { recorded: true, fulfilmentId: d.fid, attemptCount: updated.attemptCount };
    });
  }
}
