import { Injectable } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID } from 'crypto';
import QRCode from 'qrcode';
import { buildUpiIntentLink } from '@med-easy/shared';
import { Db, Tx } from '../../database/db';
import { AppError, forbidden, notFound } from '../../common/errors';
import { safeEq } from '../../common/auth';
import { audit } from '../../common/audit';
import { Env, getUpiConfig, publicUpiConfig } from '../../config/env';
import { OrdersService } from '../orders/orders.service';
import { releaseOrderStock } from '../orders/inventory.repo';
import { SettlementsService } from '../settlements/settlements.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import {
  createScanner,
  createStorageProvider,
  MAX_BYTES,
  Scanner,
  sniff,
  Storage,
} from '../prescriptions/storage';
import type { OrderStatus, PaymentStatus } from '@med-easy/shared';
import type { Principal } from '../../common/auth';

export interface PaymentProvider {
  name: string;
  supportsPartialRefund: boolean;
  createPayment(
    orderId: string,
    amountPaise: bigint,
  ): Promise<{ providerRef: string; checkoutHint: string }>;
  verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean;
  processRefund(providerRef: string, amountPaise: bigint): Promise<{ ok: boolean }>;
}
/** Sandbox provider: HMAC-SHA256 over the RAW body. Replace with a real Indian PSP adapter later. */
export const makeMockProvider = (secret: string): PaymentProvider => ({
  name: 'mock',
  supportsPartialRefund: true,
  createPayment: async () => ({
    providerRef: `mockpay_${randomBytes(8).toString('hex')}`,
    checkoutHint: 'SANDBOX: no real money moves',
  }),
  verifyWebhook: (raw, sig) =>
    !!sig && safeEq(createHmac('sha256', secret).update(raw).digest('hex'), sig),
  processRefund: async () => ({ ok: true }),
});

export function createPaymentProvider(env: Env): PaymentProvider {
  if (env.PAYMENT_PROVIDER === 'mock') {
    if (env.NODE_ENV === 'production' || env.NODE_ENV === 'staging')
      throw new Error('Mock payments are not allowed in staging/production');
    return makeMockProvider(env.PAYMENT_WEBHOOK_SECRET);
  }
  if (env.PAYMENT_PROVIDER === 'disabled') {
    const disabled = () => {
      throw new AppError(503, 'PAYMENTS_DISABLED', 'Payments are disabled in this staging environment');
    };
    return {
      name: 'disabled',
      supportsPartialRefund: false,
      createPayment: async () => disabled(),
      verifyWebhook: () => false,
      processRefund: async () => disabled(),
    };
  }
  throw new Error(`Unsupported payment provider: ${env.PAYMENT_PROVIDER}`);
}

interface WebhookEvent {
  id: string;
  type: 'payment.captured' | 'payment.failed';
  providerRef: string;
  amountPaise: string;
}

@Injectable()
export class PaymentsService {
  readonly provider: PaymentProvider;
  readonly storage: Storage;
  readonly scanner: Scanner;
  constructor(
    private db: Db,
    private env: Env,
    private orders: OrdersService,
    private wa: WhatsappService,
  ) {
    this.provider = createPaymentProvider(env);
    this.storage = createStorageProvider(env);
    this.scanner = createScanner(
      env.NODE_ENV,
      { host: env.CLAMAV_HOST || undefined, port: env.CLAMAV_PORT },
      env.FILE_UPLOADS_ENABLED !== 'false',
    );
  }

  private assertPaymentsEnabled() {
    if (this.env.PAYMENT_PROVIDER === 'disabled') {
      throw new AppError(503, 'PAYMENTS_DISABLED', 'Payments are disabled in this staging environment');
    }
  }

  /**
   * Generates a server-side PNG UPI QR code encoding the exact authoritative order amount.
   * The raw receiving VPA is kept server-side and never sent in plain HTML/JSON responses.
   */
  async generateOrderQr(me: Principal, orderId: string): Promise<Buffer> {
    this.assertPaymentsEnabled();
    const o = await this.db.one<{
      id: string;
      status: string;
      totalPaise: string;
      providerRef: string | null;
      isCod: boolean;
    }>(
      `SELECT o.id, o.status, o."totalPaise"::text,
              (SELECT "providerRef" FROM payments WHERE "orderId"=o.id AND provider<>'cod' ORDER BY "createdAt" DESC LIMIT 1) AS "providerRef",
              EXISTS (SELECT 1 FROM payments WHERE "orderId"=o.id AND provider='cod') AS "isCod"
         FROM orders o
        WHERE o.id=$1 AND o."customerId"=$2`,
      [orderId, me.userId],
    );
    if (!o) throw notFound('Order not found');
    if (o.isCod)
      throw new AppError(409, 'COD_ORDER_NO_QR', 'Cash on Delivery orders do not use a UPI QR code');
    if (o.status !== 'PENDING_PAYMENT')
      throw new AppError(409, 'NOT_PAYABLE', 'Order is not awaiting payment');
    const upi = getUpiConfig(this.env);
    if (!upi.configured || !upi.payeeVpa)
      throw new AppError(
        409,
        'UPI_NOT_CONFIGURED',
        upi.vpaError ?? 'UPI receiving VPA is not configured',
      );
    const upiLink = buildUpiIntentLink({
      vpa: upi.payeeVpa,
      payeeName: upi.payeeName,
      amountPaise: o.totalPaise,
      orderRef: o.id.slice(0, 8).toUpperCase(),
      transactionRef: o.providerRef ?? `ord_${o.id.slice(0, 8)}`,
    });
    if (!upiLink) throw new AppError(409, 'UPI_NOT_CONFIGURED', 'Unable to build UPI payment link');
    return QRCode.toBuffer(upiLink, {
      type: 'png',
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#083f3a', light: '#ffffff' },
    });
  }

  /** Stores a customer-submitted UPI payment screenshot privately for pharmacist/pharmacy review. */
  async uploadProof(me: Principal, orderId: string, content: Buffer) {
    this.assertPaymentsEnabled();
    const o = await this.db.one<{ id: string; status: string; paymentStatus: string; isCod: boolean }>(
      `SELECT o.id, o.status, o."paymentStatus",
              EXISTS (SELECT 1 FROM payments WHERE "orderId"=o.id AND provider='cod') AS "isCod"
         FROM orders o
        WHERE o.id=$1 AND o."customerId"=$2`,
      [orderId, me.userId],
    );
    if (!o) throw notFound('Order not found');
    if (o.isCod)
      throw new AppError(409, 'COD_ORDER_NO_PROOF', 'Cash on Delivery orders do not require a payment screenshot');
    if (o.status !== 'PENDING_PAYMENT')
      throw new AppError(409, 'NOT_PAYABLE', 'Payment proof can only be uploaded for orders awaiting payment');
    if (content.length === 0 || content.length > MAX_BYTES)
      throw new AppError(400, 'FILE_REJECTED', 'File must be between 1 byte and 5 MB');
    const mime = sniff(content);
    if (!mime) throw new AppError(400, 'FILE_REJECTED', 'Only PNG, JPEG or PDF files are accepted');

    const fileId = randomUUID();
    const qKey = `quarantine/proof_${fileId}`;
    const pKey = `payment-proofs/${me.userId}/${fileId}`;
    await this.storage.put(qKey, content);
    const verdict = await this.scanner.scan(content);
    if (verdict !== 'CLEAN') {
      await audit(this.db, {
        actorId: me.userId,
        action: 'payment_proof.upload_rejected',
        entityType: 'order',
        entityId: orderId,
        meta: { reason: 'malware' },
      });
      throw new AppError(400, 'FILE_REJECTED', 'File failed security scanning');
    }
    await this.storage.move(qKey, pKey);

    return this.db.tx(async (c) => {
      const proof = (
        await c.query<{ id: string; status: string; createdAt: Date }>(
          `INSERT INTO payment_proofs ("orderId","customerId","storageKey","mimeType","sizeBytes",sha256,status)
           VALUES ($1,$2,$3,$4,$5,$6,'PENDING_VERIFICATION')
           RETURNING id, status, "createdAt"`,
          [orderId, me.userId, pKey, mime, content.length, createHash('sha256').update(content).digest('hex')],
        )
      ).rows[0];
      // Never mark PAID on upload — keep PENDING until pharmacist/pharmacy approves.
      await c.query(
        `UPDATE orders SET "paymentStatus"='PENDING' WHERE id=$1 AND "paymentStatus"='UNPAID'`,
        [orderId],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'payment_proof.upload',
        entityType: 'payment_proof',
        entityId: proof.id,
        meta: { orderId },
      });
      return { proofId: proof.id, status: proof.status, createdAt: proof.createdAt };
    });
  }

  private async canReviewPaymentProof(me: Principal, orderId: string): Promise<boolean> {
    const allowedRoles = ['PHARMACIST', 'PHARMACY_OWNER', 'PHARMACY_MANAGER'];
    if (!me.roles.some((r) => allowedRoles.includes(r))) return false;
    if (me.roles.includes('PHARMACIST') && !me.roles.includes('PHARMACY_OWNER') && !me.roles.includes('PHARMACY_MANAGER')) {
      const cred = await this.db.one(
        `SELECT 1 FROM pharmacist_credentials WHERE "userId"=$1 AND verified`,
        [me.userId],
      );
      if (!cred) return false;
    }
    return !!(await this.db.one(
      `SELECT 1 FROM fulfilment_orders WHERE "orderId"=$1 AND "pharmacyId"=ANY($2::uuid[])`,
      [orderId, me.pharmacyIds],
    ));
  }

  async readProofDocument(me: Principal, orderId: string) {
    const own = await this.db.one(`SELECT 1 FROM orders WHERE id=$1 AND "customerId"=$2`, [
      orderId,
      me.userId,
    ]);
    if (!own && !(await this.canReviewPaymentProof(me, orderId)))
      throw notFound('Payment screenshot not found');
    const doc = await this.db.one<{ id: string; storageKey: string; mimeType: string }>(
      `SELECT id, "storageKey", "mimeType"
         FROM payment_proofs
        WHERE "orderId"=$1
        ORDER BY "createdAt" DESC
        LIMIT 1`,
      [orderId],
    );
    if (!doc) throw notFound('Payment screenshot not found');
    await audit(this.db, {
      actorId: me.userId,
      action: 'payment_proof.view',
      entityType: 'payment_proof',
      entityId: doc.id,
      meta: { orderId },
    });
    return { data: await this.storage.get(doc.storageKey), mime: doc.mimeType };
  }

  async listProofsForPharmacy(me: Principal) {
    const allowedRoles = ['PHARMACIST', 'PHARMACY_OWNER', 'PHARMACY_MANAGER'];
    if (!me.roles.some((r) => allowedRoles.includes(r)))
      throw forbidden('Only a pharmacist, pharmacy manager, or owner can verify payment screenshots');
    return this.db.q(
      `SELECT pp.id AS "proofId", pp."orderId", pp.status, pp."mimeType",
              pp."reviewNotes", pp."createdAt", pp."reviewedAt",
              o.status AS "orderStatus", o."paymentStatus", o."totalPaise"::text,
              o."rxRequired", ph.name AS "pharmacyName"
         FROM payment_proofs pp
         JOIN orders o ON o.id=pp."orderId"
         JOIN fulfilment_orders f ON f."orderId"=o.id
         JOIN pharmacies ph ON ph.id=f."pharmacyId"
        WHERE f."pharmacyId"=ANY($1::uuid[])
        ORDER BY CASE WHEN pp.status='PENDING_VERIFICATION' THEN 0 ELSE 1 END, pp."createdAt" DESC
        LIMIT 50`,
      [me.pharmacyIds],
    );
  }

  async reviewProof(
    me: Principal,
    proofId: string,
    decision: 'APPROVED' | 'REJECTED',
    notes?: string,
  ) {
    this.assertPaymentsEnabled();
    const proofRow = await this.db.one<{ id: string; orderId: string; status: string }>(
      `SELECT id, "orderId", status FROM payment_proofs WHERE id=$1`,
      [proofId],
    );
    if (!proofRow) throw notFound('Payment proof not found');
    if (!(await this.canReviewPaymentProof(me, proofRow.orderId)))
      throw forbidden('Only authorized pharmacy staff can verify this payment screenshot');

    const notifyOrderId = await this.db.tx(async (c) => {
      const updated = (
        await c.query<{ id: string; orderId: string }>(
          `UPDATE payment_proofs
              SET status=$2, "reviewedById"=$3, "reviewNotes"=$4, "reviewedAt"=now()
            WHERE id=$1 AND status='PENDING_VERIFICATION'
          RETURNING id, "orderId"`,
          [proofId, decision, me.userId, (notes ?? '').trim().slice(0, 400) || null],
        )
      ).rows[0];
      if (!updated)
        throw new AppError(409, 'STATE_CONFLICT', 'This payment screenshot has already been reviewed');

      const ord = (
        await c.query<{
          status: OrderStatus;
          totalPaise: string;
          rxRequired: boolean;
          prescriptionId: string | null;
        }>(
          `SELECT status, "totalPaise"::text, "rxRequired", "prescriptionId"
             FROM orders WHERE id=$1 FOR UPDATE`,
          [updated.orderId],
        )
      ).rows[0];

      if (decision === 'APPROVED') {
        const existingPay = (
          await c.query<{ id: string; status: string }>(
            `SELECT id, status FROM payments WHERE "orderId"=$1 AND provider<>'cod' ORDER BY "createdAt" DESC LIMIT 1 FOR UPDATE`,
            [updated.orderId],
          )
        ).rows[0];
        if (existingPay) {
          if (existingPay.status !== 'PAID') {
            await c.query(`UPDATE payments SET status='PAID' WHERE id=$1`, [existingPay.id]);
          }
        } else {
          await c.query(
            `INSERT INTO payments ("orderId", provider, "providerRef", "amountPaise", status)
             VALUES ($1,'upi_manual',$2,$3,'PAID')`,
            [updated.orderId, `upim_${randomBytes(8).toString('hex')}`, ord.totalPaise],
          );
        }
        await c.query(`UPDATE orders SET "paymentStatus"='PAID' WHERE id=$1`, [updated.orderId]);
        await c.query(
          `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
           VALUES ($1,'PAYMENT_CAPTURED',$2,$3)`,
          [updated.orderId, ord.totalPaise, `UPI screenshot verified by ${me.userId}`],
        );
        if (ord.status === 'PENDING_PAYMENT') {
          let rxApproved = false;
          if (ord.rxRequired && ord.prescriptionId) {
            rxApproved = !!(
              await c.query(`SELECT 1 FROM prescriptions WHERE id=$1 AND status='APPROVED'`, [
                ord.prescriptionId,
              ])
            ).rows[0];
          }
          const next: 'AWAITING_PRESCRIPTION_REVIEW' | 'AWAITING_PHARMACY' =
            ord.rxRequired && !rxApproved ? 'AWAITING_PRESCRIPTION_REVIEW' : 'AWAITING_PHARMACY';
          await this.orders.activatePendingFulfilments(
            c,
            updated.orderId,
            next,
            me.userId,
            'UPI payment screenshot verified',
          );
          await this.orders.syncParentOrderStatus(
            c,
            updated.orderId,
            me.userId,
            'UPI payment screenshot verified',
          );
          await audit(c, {
            actorId: me.userId,
            action: 'payment_proof.approved',
            entityType: 'payment_proof',
            entityId: proofId,
            meta: { orderId: updated.orderId },
          });
          return next === 'AWAITING_PHARMACY' ? updated.orderId : null;
        }
      }

      await audit(c, {
        actorId: me.userId,
        action: `payment_proof.${decision.toLowerCase()}`,
        entityType: 'payment_proof',
        entityId: proofId,
        meta: { orderId: updated.orderId },
      });
      return null;
    });
    if (notifyOrderId) await this.wa.notifyNewOrder(notifyOrderId).catch(() => undefined);
    return { reviewed: true, decision };
  }

  async createForOrder(me: Principal, orderId: string) {
    this.assertPaymentsEnabled();
    const o = await this.db.one<{ status: string; totalPaise: string; paymentStatus: string }>(
      `SELECT status, "totalPaise"::text, "paymentStatus" FROM orders WHERE id=$1 AND "customerId"=$2`,
      [orderId, me.userId],
    );
    if (!o) throw notFound('Order not found');
    const isCod = !!(await this.db.one(
      `SELECT 1 FROM payments WHERE "orderId"=$1 AND provider='cod' LIMIT 1`,
      [orderId],
    ));
    if (isCod)
      throw new AppError(
        409,
        'COD_ORDER_NO_ONLINE_PAYMENT',
        'Cash on Delivery orders do not require an online payment intent',
      );
    if (await this.isDemoOrder(this.db, orderId))
      throw new AppError(409, 'DEMO_PAYMENT_DISABLED', 'Payments are disabled for demo orders');
    if (o.status !== 'PENDING_PAYMENT')
      throw new AppError(409, 'NOT_PAYABLE', 'Order is not awaiting payment');
    const upi = publicUpiConfig(this.env);
    const open = await this.db.one<{ providerRef: string }>(
      `SELECT "providerRef" FROM payments WHERE "orderId"=$1 AND status='PENDING' AND provider<>'cod'`,
      [orderId],
    );
    if (open) {
      return {
        providerRef: open.providerRef,
        amountPaise: o.totalPaise,
        upiConfigured: upi.configured,
        vpaError: upi.vpaError,
        sandbox: true,
      };
    }
    const p = await this.provider.createPayment(orderId, BigInt(o.totalPaise));
    await this.db.q(
      `INSERT INTO payments ("orderId", provider, "providerRef", "amountPaise") VALUES ($1,$2,$3,$4)`,
      [orderId, this.provider.name, p.providerRef, o.totalPaise],
    );
    await this.db.q(
      `UPDATE orders SET "paymentStatus"='PENDING' WHERE id=$1 AND "paymentStatus"='UNPAID'`,
      [orderId],
    );
    return {
      providerRef: p.providerRef,
      amountPaise: o.totalPaise,
      upiConfigured: upi.configured,
      vpaError: upi.vpaError,
      sandbox: true,
      hint: p.checkoutHint,
    };
  }

  async simulateDemoPayment(me: Principal, orderId: string) {
    this.assertPaymentsEnabled();
    if (this.env.NODE_ENV !== 'development' || this.provider.name !== 'mock')
      throw new AppError(404, 'NOT_FOUND', 'Demo payment simulation is unavailable');

    const payment = await this.db.tx(async (c) => {
      const order = (
        await c.query<{ status: OrderStatus; paymentStatus: PaymentStatus; totalPaise: string }>(
          `SELECT status,"paymentStatus","totalPaise"::text FROM orders
            WHERE id=$1 AND "customerId"=$2 FOR UPDATE`,
          [orderId, me.userId],
        )
      ).rows[0];
      if (!order) throw notFound('Order not found');
      if (order.status !== 'PENDING_PAYMENT')
        throw new AppError(409, 'NOT_PAYABLE', 'Order is not awaiting payment');

      const isRuntimeDemoOrder = await c.query(
        `SELECT 1 FROM demo_record_registry r
          JOIN demo_record_registry customer
            ON customer.dataset=r.dataset AND customer."entityType"='users'
         WHERE r.dataset='medeasy-demo-v1' AND r."entityType"='orders'
           AND r."entityId"=$1 AND r."fixtureKey" LIKE 'runtime-order:%'
           AND customer."entityId"=$2`,
        [orderId, me.userId],
      );
      if (!isRuntimeDemoOrder.rowCount)
        throw new AppError(
          409,
          'DEMO_PAYMENT_DISABLED',
          'Only a new demo checkout can be simulated',
        );

      const pending = (
        await c.query<{ providerRef: string; amountPaise: string }>(
          `SELECT "providerRef","amountPaise"::text FROM payments
            WHERE "orderId"=$1 AND provider='mock' AND status='PENDING'
            ORDER BY "createdAt" DESC LIMIT 1 FOR UPDATE`,
          [orderId],
        )
      ).rows[0];
      if (pending) return pending;
      if (order.paymentStatus !== 'UNPAID')
        throw new AppError(
          409,
          'PAYMENT_STATE_CONFLICT',
          'No pending demo payment can be simulated',
        );

      const providerPayment = await this.provider.createPayment(orderId, BigInt(order.totalPaise));
      const created = (
        await c.query<{ providerRef: string; amountPaise: string }>(
          `INSERT INTO payments ("orderId",provider,"providerRef","amountPaise")
           VALUES ($1,'mock',$2,$3)
           RETURNING "providerRef","amountPaise"::text`,
          [orderId, providerPayment.providerRef, order.totalPaise],
        )
      ).rows[0];
      await c.query(`UPDATE orders SET "paymentStatus"='PENDING' WHERE id=$1`, [orderId]);
      return created;
    });

    const event: WebhookEvent = {
      id: `demo_${randomBytes(16).toString('hex')}`,
      type: 'payment.captured',
      providerRef: payment.providerRef,
      amountPaise: payment.amountPaise,
    };
    const raw = Buffer.from(JSON.stringify(event));
    const signature = createHmac('sha256', this.env.PAYMENT_WEBHOOK_SECRET)
      .update(raw)
      .digest('hex');
    await this.processWebhook(raw, signature, true);
    return { simulated: true, noMoneyMoved: true, provider: this.provider.name };
  }

  /** Only a signed provider webhook can change payment state. Frontend "success" is never trusted. */
  async handleWebhook(raw: Buffer, signature: string | undefined) {
    this.assertPaymentsEnabled();
    return this.processWebhook(raw, signature, false);
  }

  private async processWebhook(
    raw: Buffer,
    signature: string | undefined,
    allowDemoSimulation: boolean,
  ) {
    if (!this.provider.verifyWebhook(raw, signature))
      throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid signature');
    let ev: WebhookEvent;
    try {
      ev = JSON.parse(raw.toString('utf8')) as WebhookEvent;
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid payload');
    }
    if (!ev?.id || !ev.providerRef || !['payment.captured', 'payment.failed'].includes(ev.type))
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid payload');
    const notifyOrderId = await this.db.withTenantContext({ bypassRls: true }, async (c) => {
      const pay = (
        await c.query<{ id: string; orderId: string; amountPaise: string; status: string }>(
          `SELECT id,"orderId","amountPaise"::text,status FROM payments WHERE "providerRef"=$1 FOR UPDATE`,
          [ev.providerRef],
        )
      ).rows[0];
      if (!pay) throw notFound('Unknown payment');
      if ((await this.isDemoOrder(c, pay.orderId)) && !allowDemoSimulation)
        throw new AppError(409, 'DEMO_PAYMENT_DISABLED', 'Payments are disabled for demo orders');
      const ins = await c.query(
        `INSERT INTO payment_events (provider,"providerEventId",type,"rawHash","paymentId") VALUES ($1,$2,$3,$4,$5) ON CONFLICT (provider,"providerEventId") DO NOTHING`,
        [
          this.provider.name,
          ev.id,
          ev.type,
          createHash('sha256').update(raw).digest('hex'),
          pay.id,
        ],
      );
      if (ins.rowCount === 0) return null; // replay: already processed
      if (pay.status !== 'PENDING') return null; // terminal states never flip
      const ord = (
        await c.query<{ status: OrderStatus; rxRequired: boolean; prescriptionId: string | null }>(
          `SELECT status,"rxRequired","prescriptionId" FROM orders WHERE id=$1 FOR UPDATE`,
          [pay.orderId],
        )
      ).rows[0];
      if (ev.type === 'payment.captured') {
        if (BigInt(ev.amountPaise) !== BigInt(pay.amountPaise))
          throw new AppError(409, 'AMOUNT_MISMATCH', 'Amount mismatch');
        if (ord.status !== 'PENDING_PAYMENT') return null;
        await c.query(`UPDATE payments SET status='PAID' WHERE id=$1`, [pay.id]);
        await c.query(`UPDATE orders SET "paymentStatus"='PAID' WHERE id=$1`, [pay.orderId]);
        await c.query(
          `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo) VALUES ($1,'PAYMENT_CAPTURED',$2,$3)`,
          [pay.orderId, pay.amountPaise, `provider event ${ev.id}`],
        );
        let rxApproved = false;
        if (ord.rxRequired)
          rxApproved = !!(
            await c.query(`SELECT 1 FROM prescriptions WHERE id=$1 AND status='APPROVED'`, [
              ord.prescriptionId,
            ])
          ).rows[0];
        const next: 'AWAITING_PRESCRIPTION_REVIEW' | 'AWAITING_PHARMACY' =
          ord.rxRequired && !rxApproved ? 'AWAITING_PRESCRIPTION_REVIEW' : 'AWAITING_PHARMACY';
        await this.orders.activatePendingFulfilments(
          c,
          pay.orderId,
          next,
          null,
          'payment captured',
        );
        await this.orders.syncParentOrderStatus(c, pay.orderId, null, 'payment captured');
        await audit(c, { action: 'payment.captured', entityType: 'order', entityId: pay.orderId });
        return next === 'AWAITING_PHARMACY' ? pay.orderId : null;
      }
      await c.query(`UPDATE payments SET status='FAILED' WHERE id=$1`, [pay.id]);
      await c.query(`UPDATE orders SET "paymentStatus"='FAILED' WHERE id=$1`, [pay.orderId]);
      if (ord.status === 'PENDING_PAYMENT') {
        const pendingFs = (
          await c.query<{ id: string }>(
            `SELECT id FROM fulfilment_orders WHERE "orderId"=$1 AND status='PENDING' FOR UPDATE`,
            [pay.orderId],
          )
        ).rows;
        for (const pf of pendingFs) {
          await this.orders.transitionFulfilment(c, pf.id, pay.orderId, 'PENDING', 'FAILED', null, 'payment failed');
        }
        await this.orders.syncParentOrderStatus(c, pay.orderId, null, 'payment failed');
        await releaseOrderStock(c, pay.orderId);
      }
      return null;
    });
    if (notifyOrderId) await this.wa.notifyNewOrder(notifyOrderId).catch(() => undefined);
    return { received: true };
  }

  // ---------- Refunds: request -> approve (admin) -> process; ledger & settlements corrected atomically ----------
  async requestRefund(
    me: Principal,
    orderId: string,
    reason: string,
    opts?: {
      refundType?: 'FULL' | 'FULFILMENT' | 'ITEM';
      fulfilmentId?: string;
      orderItemId?: string;
      idempotencyKey?: string;
    },
  ) {
    this.assertPaymentsEnabled();
    const refundType = opts?.refundType ?? (opts?.orderItemId ? 'ITEM' : opts?.fulfilmentId ? 'FULFILMENT' : 'FULL');
    const idem = opts?.idempotencyKey?.trim() || null;

    if (idem) {
      const existing = await this.db.one<{ id: string }>(
        `SELECT id FROM refunds WHERE "idempotencyKey"=$1`,
        [idem],
      );
      if (existing) return { refundId: existing.id, replayed: true };
    }

    return this.db.tx(async (c) => {
      const pay = (
        await c.query<{ pid: string; amt: string; deliveryFeePaise: string }>(
          `SELECT p.id AS pid, p."amountPaise"::text AS amt, o."deliveryFeePaise"::text
             FROM payments p
             JOIN orders o ON o.id=p."orderId"
             JOIN fulfilment_orders f ON f."orderId"=o.id
            WHERE o.id=$1 AND p.status='PAID' AND f."pharmacyId" = ANY($2::uuid[])
              AND NOT EXISTS (
                SELECT 1 FROM demo_record_registry r
                 WHERE r.dataset='medeasy-demo-v1' AND r."entityType"='orders' AND r."entityId"=o.id
              )
            ORDER BY p."createdAt" DESC
            LIMIT 1
            FOR UPDATE OF p`,
          [orderId, me.pharmacyIds],
        )
      ).rows[0];
      if (!pay) throw notFound('Order not found');

      let refundAmount = 0n;
      let deliveryRefund = 0n;
      let targetFulfilmentId: string | null = null;
      let targetItemId: string | null = null;

      if (refundType === 'ITEM') {
        if (!opts?.orderItemId) throw new AppError(400, 'VALIDATION_ERROR', 'orderItemId is required for ITEM refund');
        const it = (
          await c.query<{ id: string; fulfilmentId: string; totalPaise: string; refundedPaise: string }>(
            `SELECT oi.id, oi."fulfilmentId", oi."totalPaise"::text, oi."refundedPaise"::text
               FROM order_items oi JOIN fulfilment_orders f ON f.id=oi."fulfilmentId"
              WHERE oi.id=$1 AND oi."orderId"=$2 AND f."pharmacyId"=ANY($3::uuid[])`,
            [opts.orderItemId, orderId, me.pharmacyIds],
          )
        ).rows[0];
        if (!it) throw notFound('Order item not found');
        const remaining = BigInt(it.totalPaise) - BigInt(it.refundedPaise);
        if (remaining <= 0n) throw new AppError(409, 'ALREADY_REFUNDED', 'This item has already been refunded');
        refundAmount = remaining;
        targetFulfilmentId = it.fulfilmentId;
        targetItemId = it.id;
      } else if (refundType === 'FULFILMENT') {
        if (!opts?.fulfilmentId) throw new AppError(400, 'VALIDATION_ERROR', 'fulfilmentId is required for FULFILMENT refund');
        const f = (
          await c.query<{ id: string; status: string; medicineSubtotalPaise: string; allocatedDeliveryFeePaise: string }>(
            `SELECT id, status, "medicineSubtotalPaise"::text, "allocatedDeliveryFeePaise"::text
               FROM fulfilment_orders
              WHERE id=$1 AND "orderId"=$2 AND "pharmacyId"=ANY($3::uuid[])`,
            [opts.fulfilmentId, orderId, me.pharmacyIds],
          )
        ).rows[0];
        if (!f) throw notFound('Fulfilment not found');
        const itemSum = (
          await c.query<{ rem: string }>(
            `SELECT COALESCE(sum("totalPaise"-"refundedPaise"),0)::text AS rem
               FROM order_items WHERE "fulfilmentId"=$1 AND "itemStatus"<>'REASSIGNED'`,
            [f.id],
          )
        ).rows[0].rem;
        // Include allocated delivery fee ONLY if delivery has not occurred.
        deliveryRefund = ['OUT_FOR_DELIVERY', 'DELIVERED'].includes(f.status)
          ? 0n
          : BigInt(f.allocatedDeliveryFeePaise);
        refundAmount = BigInt(itemSum) + deliveryRefund;
        targetFulfilmentId = f.id;
      } else {
        refundAmount = BigInt(pay.amt);
        deliveryRefund = BigInt(pay.deliveryFeePaise);
      }

      if (refundAmount <= 0n) throw new AppError(409, 'STATE_CONFLICT', 'Nothing left to refund');

      // Prevent cumulative refunds exceeding captured payment.
      const already = (
        await c.query<{ total: string }>(
          `SELECT COALESCE(sum("amountPaise"),0)::text AS total
             FROM refunds WHERE "paymentId"=$1 AND status IN ('REQUESTED','APPROVED','PROCESSED')`,
          [pay.pid],
        )
      ).rows[0].total;
      if (BigInt(already) + refundAmount > BigInt(pay.amt)) {
        throw new AppError(
          409,
          'REFUND_EXCEEDS_PAYMENT',
          'Requested refund exceeds the remaining captured payment balance',
        );
      }

      const r = (
        await c.query<{ id: string }>(
          `INSERT INTO refunds ("paymentId","orderId","fulfilmentId","orderItemId","refundType","amountPaise","deliveryRefundPaise","requestedById",reason,"idempotencyKey")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [
            pay.pid,
            orderId,
            targetFulfilmentId,
            targetItemId,
            refundType,
            refundAmount.toString(),
            deliveryRefund.toString(),
            me.userId,
            reason.slice(0, 300),
            idem,
          ],
        )
      ).rows[0];
      await audit(c, {
        actorId: me.userId,
        action: 'refund.request',
        entityType: 'refund',
        entityId: r.id,
        meta: { orderId, refundType, amountPaise: refundAmount.toString(), deliveryRefundPaise: deliveryRefund.toString() },
      });
      return { refundId: r.id, amountPaise: refundAmount.toString(), refundType, replayed: false };
    });
  }

  async approveRefund(me: Principal, refundId: string) {
    this.assertPaymentsEnabled();
    await this.db.tx(async (c) => {
      const r = (
        await c.query<{
          id: string;
          paymentId: string;
          orderId: string;
          fulfilmentId: string | null;
          orderItemId: string | null;
          refundType: 'FULL' | 'FULFILMENT' | 'ITEM';
          amountPaise: string;
          deliveryRefundPaise: string;
          providerRef: string;
          paymentAmountPaise: string;
        }>(
          `UPDATE refunds r SET status='APPROVED', "approvedById"=$2
             FROM payments p
            WHERE r.id=$1 AND r.status='REQUESTED' AND p.id=r."paymentId"
          RETURNING r.id, r."paymentId", p."orderId", r."fulfilmentId", r."orderItemId",
                    r."refundType", r."amountPaise"::text, r."deliveryRefundPaise"::text,
                    p."providerRef", p."amountPaise"::text AS "paymentAmountPaise"`,
          [refundId, me.userId],
        )
      ).rows[0];
      if (!r) throw notFound('Refund request not found');
      if (await this.isDemoOrder(c, r.orderId))
        throw new AppError(409, 'DEMO_PAYMENT_DISABLED', 'Payments are disabled for demo orders');

      const isPartial = BigInt(r.amountPaise) < BigInt(r.paymentAmountPaise);
      if (isPartial && !this.provider.supportsPartialRefund) {
        throw new AppError(
          409,
          'PARTIAL_REFUND_UNSUPPORTED',
          `Payment provider "${this.provider.name}" does not support automated partial refunds`,
        );
      }

      if (!(await this.provider.processRefund(r.providerRef, BigInt(r.amountPaise))).ok)
        throw new AppError(502, 'REFUND_FAILED', 'Refund provider error');

      await c.query(`UPDATE refunds SET status='PROCESSED', "processedAt"=now() WHERE id=$1`, [r.id]);

      // Track refundedPaise per item.
      if (r.orderItemId) {
        const medOnly = BigInt(r.amountPaise) - BigInt(r.deliveryRefundPaise);
        await c.query(
          `UPDATE order_items SET "refundedPaise"=LEAST("totalPaise", "refundedPaise"+$2) WHERE id=$1`,
          [r.orderItemId, medOnly.toString()],
        );
      } else if (r.fulfilmentId) {
        await c.query(
          `UPDATE order_items SET "refundedPaise"="totalPaise" WHERE "fulfilmentId"=$1 AND "itemStatus"<>'REASSIGNED'`,
          [r.fulfilmentId],
        );
      } else {
        await c.query(
          `UPDATE order_items SET "refundedPaise"="totalPaise" WHERE "orderId"=$1 AND "itemStatus"<>'REASSIGNED'`,
          [r.orderId],
        );
      }

      // Append immutable ledger entry (REFUND vs PARTIAL_REFUND).
      await c.query(
        `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
         VALUES ($1,$2,$3,$4)`,
        [
          r.orderId,
          isPartial ? 'PARTIAL_REFUND' : 'REFUND',
          `-${r.amountPaise}`,
          `refund ${r.id} (${r.refundType})`,
        ],
      );

      // Adjust accrued pharmacy & (only when deliveryRefundPaise > 0) delivery settlements!
      const medRefund = BigInt(r.amountPaise) - BigInt(r.deliveryRefundPaise);
      await SettlementsService.adjustForRefund(c, {
        orderId: r.orderId,
        refundId: r.id,
        fulfilmentId: r.fulfilmentId,
        medicineRefundPaise: (medRefund > 0n ? medRefund : 0n).toString(),
        deliveryRefundPaise: r.deliveryRefundPaise,
        isFullRefund: !isPartial || r.refundType === 'FULL',
      });

      // Only flip order paymentStatus to REFUNDED when cumulative processed refunds cover the full payment.
      const totals = (
        await c.query<{ processed: string; requested: number }>(
          `SELECT COALESCE(sum("amountPaise") FILTER (WHERE status='PROCESSED'),0)::text AS processed,
                  count(*) FILTER (WHERE status='REQUESTED')::int AS requested
             FROM refunds WHERE "paymentId"=$1`,
          [r.paymentId],
        )
      ).rows[0];
      const nextPayStatus: PaymentStatus =
        BigInt(totals.processed) >= BigInt(r.paymentAmountPaise)
          ? 'REFUNDED'
          : totals.requested > 0
            ? 'REFUND_PENDING'
            : 'PAID';
      await c.query(`UPDATE orders SET "paymentStatus"=$2 WHERE id=$1`, [r.orderId, nextPayStatus]);

      await audit(c, {
        actorId: me.userId,
        action: 'refund.approve',
        entityType: 'refund',
        entityId: r.id,
        meta: { orderId: r.orderId, refundType: r.refundType, amountPaise: r.amountPaise, nextPayStatus },
      });
    });
  }

  private async isDemoOrder(client: Db | Tx, orderId: string) {
    const query = `SELECT 1 FROM demo_record_registry
                    WHERE dataset='medeasy-demo-v1' AND "entityType"='orders' AND "entityId"=$1`;
    if (client instanceof Db) return !!(await client.one(query, [orderId]));
    return (await client.query(query, [orderId])).rowCount === 1;
  }
}
