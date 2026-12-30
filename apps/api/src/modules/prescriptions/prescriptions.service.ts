import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { Db } from '../../database/db';
import { AppError, forbidden, notFound } from '../../common/errors';
import { audit } from '../../common/audit';
import { Env } from '../../config/env';
import {
  createScanner,
  createStorageProvider,
  MAX_BYTES,
  Scanner,
  sniff,
  Storage,
} from './storage';
import { extractDemoPdfText } from './demo-pdf-extractor';
import { OrdersService } from '../orders/orders.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import type { OrderStatus } from '@med-easy/shared';
import type { Principal } from '../../common/auth';

@Injectable()
export class PrescriptionsService {
  readonly storage: Storage;
  readonly scanner: Scanner;
  constructor(
    private db: Db,
    env: Env,
    private orders: OrdersService,
    private wa: WhatsappService,
  ) {
    this.storage = createStorageProvider(env);
    this.scanner = createScanner(
      env.NODE_ENV,
      { host: env.CLAMAV_HOST || undefined, port: env.CLAMAV_PORT },
      env.FILE_UPLOADS_ENABLED !== 'false',
    );
  }

  /** Quarantine -> validate signature/size -> scan -> private storage -> metadata + checksum. */
  async upload(me: Principal, content: Buffer) {
    if (content.length === 0 || content.length > MAX_BYTES)
      throw new AppError(400, 'FILE_REJECTED', 'File must be between 1 byte and 5 MB');
    const mime = sniff(content);
    if (!mime) throw new AppError(400, 'FILE_REJECTED', 'Only PDF, JPEG or PNG files are accepted');
    const id = randomUUID(),
      qKey = `quarantine/${id}`,
      pKey = `private/${me.userId}/${id}`;
    await this.storage.put(qKey, content);
    const verdict = await this.scanner.scan(content);
    if (verdict !== 'CLEAN') {
      await audit(this.db, {
        actorId: me.userId,
        action: 'prescription.upload_rejected',
        entityType: 'prescription',
        meta: { reason: 'malware' },
      });
      throw new AppError(400, 'FILE_REJECTED', 'File failed security scanning');
    }
    await this.storage.move(qKey, pKey);
    return this.db.tx(async (c) => {
      const p = (
        await c.query<{ id: string }>(
          `INSERT INTO prescriptions ("customerId", status) VALUES ($1,'PENDING_REVIEW') RETURNING id`,
          [me.userId],
        )
      ).rows[0];
      await c.query(
        `INSERT INTO prescription_documents ("prescriptionId","storageKey","mimeType","sizeBytes",sha256,"scanStatus") VALUES ($1,$2,$3,$4,$5,'CLEAN')`,
        [p.id, pKey, mime, content.length, createHash('sha256').update(content).digest('hex')],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'prescription.upload',
        entityType: 'prescription',
        entityId: p.id,
      });
      return { prescriptionId: p.id };
    });
  }

  async listOwn(customerId: string) {
    return this.db.q(
      `SELECT id,status,"createdAt"
         FROM prescriptions
        WHERE "customerId"=$1
        ORDER BY "createdAt" DESC
        LIMIT 50`,
      [customerId],
    );
  }

  async extractDemoText(me: Principal, prescriptionId: string) {
    if (!(await this.canReview(me, prescriptionId))) throw notFound('Prescription not found');
    const document = await this.db.one<{
      storageKey: string;
      mimeType: string;
      sha256: string;
      isDemo: boolean;
    }>(
      `SELECT d."storageKey",d."mimeType",d.sha256,
              EXISTS (SELECT 1 FROM demo_record_registry r
                       WHERE r.dataset='medeasy-demo-v1'
                         AND r."entityType"='prescription_documents' AND r."entityId"=d.id) AS "isDemo"
         FROM prescription_documents d
        WHERE d."prescriptionId"=$1 AND d."scanStatus"='CLEAN'
        ORDER BY d.id LIMIT 1`,
      [prescriptionId],
    );
    if (!document) throw notFound('Prescription document not found');
    if (!document.isDemo)
      throw new AppError(
        409,
        'DEMO_EXTRACTION_ONLY',
        'Text extraction is limited to synthetic demo PDFs',
      );
    if (document.mimeType !== 'application/pdf')
      throw new AppError(
        409,
        'DEMO_EXTRACTION_UNAVAILABLE',
        'Demo text extraction supports PDF samples only',
      );

    const data = await this.storage.get(document.storageKey);
    if (createHash('sha256').update(data).digest('hex') !== document.sha256)
      throw new AppError(
        409,
        'DOCUMENT_INTEGRITY_ERROR',
        'The stored document failed its integrity check',
      );
    const extraction = extractDemoPdfText(data);
    if (!extraction)
      throw new AppError(
        409,
        'DEMO_EXTRACTION_UNAVAILABLE',
        'This synthetic PDF has no readable text layer',
      );
    await audit(this.db, {
      actorId: me.userId,
      action: 'prescription.demo_text_extracted',
      entityType: 'prescription',
      entityId: prescriptionId,
      meta: { mode: extraction.mode },
    });
    return extraction;
  }

  /** A fulfilling pharmacy owner or verified pharmacist may see a prescription attached to their pharmacy's order. */
  private async canReview(me: Principal, prescriptionId: string) {
    const isOwner = me.roles.includes('PHARMACY_OWNER');
    const isPharmacist = me.roles.includes('PHARMACIST');
    if (!isOwner && !isPharmacist) return false;
    if (!isOwner) {
      const cred = await this.db.one(
        `SELECT 1 FROM pharmacist_credentials WHERE "userId"=$1 AND verified`,
        [me.userId],
      );
      if (!cred) return false;
    }
    return !!(await this.db.one(
      `SELECT 1 FROM orders o JOIN fulfilment_orders f ON f."orderId"=o.id WHERE o."prescriptionId"=$1 AND f."pharmacyId" = ANY($2::uuid[])`,
      [prescriptionId, me.pharmacyIds],
    ));
  }
  async queue(me: Principal) {
    await this.reviewer(me);
    return this.db.q(
      `SELECT DISTINCT p.id, p.status, p."createdAt", o.id AS "orderId",
              o.status AS "orderStatus", o."totalPaise"::text AS "totalPaise",
              ph.name AS "pharmacyName", ph.city AS "pharmacyCity"
         FROM prescriptions p
         JOIN orders o ON o."prescriptionId"=p.id
         JOIN fulfilment_orders f ON f."orderId"=o.id
         JOIN pharmacies ph ON ph.id=f."pharmacyId"
        WHERE f."pharmacyId" = ANY($1::uuid[])
          AND p.status IN ('PENDING_REVIEW','CLARIFICATION_REQUESTED')
        ORDER BY p."createdAt"`,
      [me.pharmacyIds],
    );
  }
  async reviewer(me: Principal) {
    const isOwner = me.roles.includes('PHARMACY_OWNER');
    const isPharmacist = me.roles.includes('PHARMACIST');
    if (!isOwner && !isPharmacist)
      throw forbidden('Only a pharmacy owner or verified pharmacist can access the review desk');
    const verifiedIdentity = await this.db.one<{
      fullName: string;
      registrationNumber: string;
      council: string;
    }>(
      `SELECT u."fullName", c."registrationNumber", c.council
         FROM users u
         JOIN pharmacist_credentials c ON c."userId"=u.id
        WHERE u.id=$1 AND c.verified`,
      [me.userId],
    );
    if (verifiedIdentity) return verifiedIdentity;
    if (isOwner) {
      const owner = await this.db.one<{ fullName: string }>(
        `SELECT "fullName" FROM users WHERE id=$1`,
        [me.userId],
      );
      if (!owner) throw forbidden('Pharmacy owner account not found');
      return {
        fullName: owner.fullName,
        registrationNumber: 'PHARMACY-OWNER',
        council: 'Pharmacy Owner Desk',
      };
    }
    throw forbidden('A verified pharmacist registration is required');
  }
  async reviewHistory(me: Principal, prescriptionId: string) {
    if (!(await this.canReview(me, prescriptionId))) throw notFound('Prescription not found');
    return this.db.q(
      `SELECT r.decision, r.notes, r."createdAt",
              u."fullName" AS "pharmacistName",
              COALESCE(c."registrationNumber", 'PHARMACY-OWNER') AS "registrationNumber"
         FROM prescription_reviews r
         JOIN users u ON u.id=r."pharmacistId"
         LEFT JOIN pharmacist_credentials c ON c."userId"=u.id
        WHERE r."prescriptionId"=$1
        ORDER BY r."createdAt" DESC`,
      [prescriptionId],
    );
  }
  async readDocument(me: Principal, prescriptionId: string) {
    const own = await this.db.one(`SELECT 1 FROM prescriptions WHERE id=$1 AND "customerId"=$2`, [
      prescriptionId,
      me.userId,
    ]);
    if (!own && !(await this.canReview(me, prescriptionId)))
      throw notFound('Prescription not found'); // delivery partners, inventory staff, other tenants all land here
    const d = await this.db.one<{ storageKey: string; mimeType: string }>(
      `SELECT "storageKey","mimeType" FROM prescription_documents WHERE "prescriptionId"=$1 AND "scanStatus"='CLEAN' LIMIT 1`,
      [prescriptionId],
    );
    if (!d) throw notFound('Prescription not found');
    await audit(this.db, {
      actorId: me.userId,
      action: 'prescription.view',
      entityType: 'prescription',
      entityId: prescriptionId,
    });
    return { data: await this.storage.get(d.storageKey), mime: d.mimeType };
  }
  async review(
    me: Principal,
    prescriptionId: string,
    decision: 'APPROVED' | 'REJECTED' | 'CLARIFICATION_REQUESTED',
    notes?: string,
  ) {
    if (!(await this.canReview(me, prescriptionId)))
      throw forbidden(
        'Only the fulfilling pharmacy owner or a verified pharmacist can review this prescription',
      );
    const notify = await this.db.tx(async (c) => {
      const r = await c.query(
        `UPDATE prescriptions SET status=$2 WHERE id=$1 AND status IN ('PENDING_REVIEW','CLARIFICATION_REQUESTED')`,
        [prescriptionId, decision],
      );
      if (r.rowCount !== 1)
        throw new AppError(409, 'STATE_CONFLICT', 'Prescription is not awaiting review');
      await c.query(
        `INSERT INTO prescription_reviews ("prescriptionId","pharmacistId",decision,notes) VALUES ($1,$2,$3,$4)`,
        [prescriptionId, me.userId, decision, (notes ?? '').slice(0, 500) || null],
      );
      let orderToNotify: string | null = null;
      for (const o of (
        await c.query<{ id: string; status: OrderStatus; paymentStatus: string }>(
          `SELECT id,status,"paymentStatus" FROM orders WHERE "prescriptionId"=$1 FOR UPDATE`,
          [prescriptionId],
        )
      ).rows) {
        if (decision === 'APPROVED' && o.status === 'AWAITING_PRESCRIPTION_REVIEW') {
          await this.orders.releaseFulfilmentsAfterRxApproval(c, o.id, me.userId);
          orderToNotify = o.id;
        }
        if (
          decision === 'REJECTED' &&
          ['AWAITING_PRESCRIPTION_REVIEW', 'PENDING_PAYMENT'].includes(o.status)
        ) {
          const targetStatus = o.status === 'PENDING_PAYMENT' ? 'CANCELLED' : 'REJECTED';
          const fs = (
            await c.query<{ id: string; status: string }>(
              `SELECT id, status FROM fulfilment_orders WHERE "orderId"=$1 AND status IN ('PENDING','AWAITING_PRESCRIPTION_REVIEW') FOR UPDATE`,
              [o.id],
            )
          ).rows;
          for (const f of fs) {
            await this.orders.transitionFulfilment(
              c,
              f.id,
              o.id,
              f.status as Parameters<typeof this.orders.transitionFulfilment>[3],
              targetStatus,
              me.userId,
              'prescription rejected',
            );
          }
          await this.orders.transition(
            c,
            o.id,
            o.status,
            targetStatus,
            me.userId,
            'prescription rejected',
          );
          const { releaseOrderStock } = await import('../orders/inventory.repo');
          await releaseOrderStock(c, o.id);
          if (o.paymentStatus === 'PAID')
            await c.query(`UPDATE orders SET "paymentStatus"='REFUND_PENDING' WHERE id=$1`, [o.id]);
        }
      }
      const pharmacyRef = (
        await c.query<{ pharmacyId: string }>(
          `SELECT f."pharmacyId"
             FROM orders o
             JOIN fulfilment_orders f ON f."orderId"=o.id
            WHERE o."prescriptionId"=$1 AND f."pharmacyId"=ANY($2::uuid[])
            LIMIT 1`,
          [prescriptionId, me.pharmacyIds],
        )
      ).rows[0];
      await audit(c, {
        actorId: me.userId,
        action: `prescription.${decision.toLowerCase()}`,
        entityType: 'prescription',
        entityId: prescriptionId,
        pharmacyId: pharmacyRef?.pharmacyId,
        meta: {
          reviewerRole: me.roles.includes('PHARMACY_OWNER') ? 'PHARMACY_OWNER' : 'PHARMACIST',
        },
      });
      return orderToNotify;
    });
    if (notify) await this.wa.notifyNewOrder(notify).catch(() => undefined);
  }
}
