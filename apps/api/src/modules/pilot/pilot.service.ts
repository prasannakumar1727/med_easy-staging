import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Db } from '../../database/db';
import { AppError, notFound } from '../../common/errors';
import { audit } from '../../common/audit';
import { uuid } from '../../common/validation';
import { Env } from '../../config/env';
import type { Principal } from '../../common/auth';

export const createTicketSchema = z.object({
  orderId: uuid.optional(),
  category: z.enum(['ORDER', 'PAYMENT', 'DELIVERY', 'PRESCRIPTION', 'ACCOUNT', 'OTHER']),
  subject: z.string().trim().min(4).max(140),
  description: z.string().trim().min(10).max(2000),
});

export const updateTicketSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
  adminNotes: z.string().trim().max(1000).optional(),
});

@Injectable()
export class PilotService {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  // ── Prescription clarification messages (owner customer, fulfilling pharmacy owner, or verified pharmacist) ──
  private async canAccessRx(
    me: Principal,
    prescriptionId: string,
  ): Promise<'CUSTOMER' | 'PHARMACIST' | null> {
    const own = await this.db.one(
      `SELECT 1 FROM prescriptions WHERE id=$1 AND "customerId"=$2`,
      [prescriptionId, me.userId],
    );
    if (own) return 'CUSTOMER';
    const isOwner = me.roles.includes('PHARMACY_OWNER');
    const isPharmacist = me.roles.includes('PHARMACIST');
    if (isOwner || isPharmacist) {
      if (!isOwner) {
        const cred = await this.db.one(
          `SELECT 1 FROM pharmacist_credentials WHERE "userId"=$1 AND verified`,
          [me.userId],
        );
        if (!cred) return null;
      }
      const linked = await this.db.one(
        `SELECT 1 FROM orders o JOIN fulfilment_orders f ON f."orderId"=o.id
          WHERE o."prescriptionId"=$1 AND f."pharmacyId"=ANY($2::uuid[])`,
        [prescriptionId, me.pharmacyIds],
      );
      if (linked) return 'PHARMACIST';
    }
    return null;
  }

  async listPrescriptionMessages(me: Principal, prescriptionId: string) {
    const role = await this.canAccessRx(me, prescriptionId);
    if (!role) throw notFound('Prescription not found');
    return this.db.q(
      `SELECT m.id, m."senderRole", m.body, m."createdAt", u."fullName" AS "senderName"
         FROM prescription_messages m
         JOIN users u ON u.id=m."senderId"
        WHERE m."prescriptionId"=$1
        ORDER BY m."createdAt" ASC`,
      [prescriptionId],
    );
  }

  async postPrescriptionMessage(me: Principal, prescriptionId: string, body: string) {
    const role = await this.canAccessRx(me, prescriptionId);
    if (!role) throw notFound('Prescription not found');
    const clean = body.trim();
    if (clean.length < 2 || clean.length > 1000) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Message must be between 2 and 1000 characters');
    }
    return this.db.tx(async (c) => {
      const row = (
        await c.query<{ id: string; senderRole: string; body: string; createdAt: Date }>(
          `INSERT INTO prescription_messages ("prescriptionId","senderId","senderRole",body)
           VALUES ($1,$2,$3,$4)
           RETURNING id, "senderRole", body, "createdAt"`,
          [prescriptionId, me.userId, role, clean],
        )
      ).rows[0];
      // Notify customer via in-app notification when pharmacist sends a clarification message.
      if (role === 'PHARMACIST') {
        const rx = (
          await c.query<{ customerId: string }>(
            `SELECT "customerId" FROM prescriptions WHERE id=$1`,
            [prescriptionId],
          )
        ).rows[0];
        if (rx) {
          await c.query(
            `INSERT INTO order_notifications ("userId",channel,"eventKey",message,status,attempts,"sentAt")
             VALUES ($1,'IN_APP','prescription.clarification',$2,'SENT',1,now())`,
            [rx.customerId, 'A pharmacist sent a clarification message on your prescription.'],
          );
        }
      }
      await audit(c, {
        actorId: me.userId,
        action: 'prescription.message_send',
        entityType: 'prescription',
        entityId: prescriptionId,
        meta: { senderRole: role },
      });
      return row;
    });
  }

  // ── Lightweight customer support / complaint tickets ──
  async createTicket(me: Principal, input: z.infer<typeof createTicketSchema>) {
    if (input.orderId) {
      const own = await this.db.one(`SELECT 1 FROM orders WHERE id=$1 AND "customerId"=$2`, [
        input.orderId,
        me.userId,
      ]);
      if (!own) throw notFound('Order not found');
    }
    const row = await this.db.tx(async (c) => {
      const t = (
        await c.query<{ id: string; status: string; createdAt: Date }>(
          `INSERT INTO support_tickets ("userId","orderId",category,subject,description,status)
           VALUES ($1,$2,$3,$4,$5,'OPEN')
           RETURNING id, status, "createdAt"`,
          [me.userId, input.orderId ?? null, input.category, input.subject, input.description],
        )
      ).rows[0];
      await audit(c, {
        actorId: me.userId,
        action: 'support.ticket_create',
        entityType: 'support_ticket',
        entityId: t.id,
        meta: { category: input.category, orderId: input.orderId ?? null },
      });
      return t;
    });
    return row;
  }

  async listMyTickets(me: Principal) {
    return this.db.q(
      `SELECT id, "orderId", category, subject, description, status, "adminNotes", "resolvedAt", "createdAt", "updatedAt"
         FROM support_tickets
        WHERE "userId"=$1
        ORDER BY "createdAt" DESC
        LIMIT 50`,
      [me.userId],
    );
  }

  async listAdminTickets(demoOnly = false) {
    return this.db.q(
      `SELECT t.id, t."orderId", t.category, t.subject, t.description, t.status,
              t."adminNotes", t."resolvedAt", t."createdAt", t."updatedAt",
              u."fullName" AS "customerName", u.email AS "customerEmail"
         FROM support_tickets t
         JOIN users u ON u.id=t."userId"
        WHERE (NOT $1 OR EXISTS (SELECT 1 FROM demo_record_registry d
                 WHERE d."entityType"='users' AND d."entityId"=t."userId"))
        ORDER BY CASE WHEN t.status='OPEN' THEN 0 WHEN t.status='IN_PROGRESS' THEN 1 ELSE 2 END, t."createdAt" DESC
        LIMIT 100`,
      [demoOnly],
    );
  }

  async updateAdminTicket(me: Principal, id: string, input: z.infer<typeof updateTicketSchema>) {
    return this.db.tx(async (c) => {
      const updated = (
        await c.query<{ id: string; userId: string; status: string }>(
          `UPDATE support_tickets
              SET status=$2,
                  "adminNotes"=COALESCE($3, "adminNotes"),
                  "assignedToId"=$4,
                  "resolvedAt"=CASE WHEN $2 IN ('RESOLVED','CLOSED') THEN COALESCE("resolvedAt", now()) ELSE NULL END,
                  "updatedAt"=now()
            WHERE id=$1
          RETURNING id, "userId", status`,
          [id, input.status, input.adminNotes ?? null, me.userId],
        )
      ).rows[0];
      if (!updated) throw notFound('Support ticket not found');
      await c.query(
        `INSERT INTO order_notifications ("userId",channel,"eventKey",message,status,attempts,"sentAt")
         VALUES ($1,'IN_APP','support.ticket_updated',$2,'SENT',1,now())`,
        [updated.userId, `Your support ticket #${id.slice(0, 8).toUpperCase()} is now ${input.status}.`],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'support.ticket_update',
        entityType: 'support_ticket',
        entityId: id,
        meta: { status: input.status },
      });
      return updated;
    });
  }

  // ── Order Notifications & Retry ──
  async listMyNotifications(me: Principal) {
    return this.db.q(
      `SELECT id, "orderId", channel, "eventKey", message, status, attempts, "sentAt", "createdAt"
         FROM order_notifications
        WHERE "userId"=$1
        ORDER BY "createdAt" DESC
        LIMIT 50`,
      [me.userId],
    );
  }

  async listAdminNotifications(demoOnly = false) {
    return this.db.q(
      `SELECT n.id, n."orderId", n."userId", u.email, n.channel, n."eventKey",
              n.message, n.status, n.attempts, n."lastError", n."sentAt", n."createdAt"
         FROM order_notifications n
         LEFT JOIN users u ON u.id=n."userId"
        WHERE (NOT $1 OR EXISTS (SELECT 1 FROM demo_record_registry d
                 WHERE d."entityType"='users' AND d."entityId"=n."userId"))
        ORDER BY CASE WHEN n.status='FAILED' THEN 0 WHEN n.status='QUEUED' THEN 1 ELSE 2 END, n."createdAt" DESC
        LIMIT 100`,
      [demoOnly],
    );
  }

  async retryNotification(me: Principal, id: string) {
    return this.db.tx(async (c) => {
      const n = (
        await c.query<{ id: string; channel: string; status: string }>(
          `SELECT id, channel, status FROM order_notifications WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!n) throw notFound('Notification not found');
      let nextStatus: 'SENT' | 'SKIPPED' = 'SENT';
      let lastError: string | null = null;
      if (n.channel === 'WHATSAPP' && this.env.WHATSAPP_PROVIDER === 'none') {
        nextStatus = 'SKIPPED';
        lastError = 'WHATSAPP_PROVIDER is not configured';
      } else if (n.channel === 'EMAIL' && this.env.EMAIL_PROVIDER === 'none') {
        nextStatus = 'SKIPPED';
        lastError = 'EMAIL_PROVIDER is not configured';
      }
      await c.query(
        `UPDATE order_notifications
            SET status=$2, attempts=attempts+1, "lastError"=$3,
                "sentAt"=CASE WHEN $2='SENT' THEN now() ELSE "sentAt" END,
                "updatedAt"=now()
          WHERE id=$1`,
        [id, nextStatus, lastError],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'notification.retry',
        entityType: 'order_notification',
        entityId: id,
        meta: { nextStatus },
      });
      return { id, status: nextStatus, lastError };
    });
  }

  // ── Failed Delivery Reporting (keeps fulfilment recoverable, never falsely marks DELIVERED) ──
  async reportFailedDelivery(
    me: Principal,
    orderId: string,
    reason: string,
    fulfilmentId?: string,
  ) {
    const cleanReason = reason.trim().slice(0, 300);
    if (cleanReason.length < 3) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Provide a brief reason for the failed delivery attempt');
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

  // ── Admin Daily Reconciliation & Operational CSV Report ──
  async getReconciliationSummary(date?: string) {
    const targetDate =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date());

    const summary = await this.db.one<{
      upiCapturedPaise: string;
      codCollectedPaise: string;
      codPendingPaise: string;
      refundsProcessedPaise: string;
      pharmacyPayablePaise: string;
      pharmacySettledPaise: string;
      deliveryPayablePaise: string;
      deliverySettledPaise: string;
      discrepancyCount: number;
    }>(
      `SELECT
         COALESCE((SELECT sum("amountPaise") FROM payments WHERE provider<>'cod' AND status='PAID'),0)::text AS "upiCapturedPaise",
         COALESCE((SELECT sum("amountPaise") FROM payments WHERE provider='cod' AND status='PAID'),0)::text AS "codCollectedPaise",
         COALESCE((SELECT sum("amountPaise") FROM payments WHERE provider='cod' AND status='PENDING'),0)::text AS "codPendingPaise",
         COALESCE((SELECT sum("amountPaise") FROM refunds WHERE status='PROCESSED'),0)::text AS "refundsProcessedPaise",
         COALESCE((SELECT sum("netPayablePaise"+"adjustmentPaise") FROM pharmacy_settlements WHERE status IN ('PENDING_SETTLEMENT','ACCRUED')),0)::text AS "pharmacyPayablePaise",
         COALESCE((SELECT sum("netPayablePaise"+"adjustmentPaise") FROM pharmacy_settlements WHERE status='SETTLED'),0)::text AS "pharmacySettledPaise",
         COALESCE((SELECT sum("payoutPaise"+"adjustmentPaise") FROM delivery_settlements WHERE status='PENDING_SETTLEMENT'),0)::text AS "deliveryPayablePaise",
         COALESCE((SELECT sum("payoutPaise"+"adjustmentPaise") FROM delivery_settlements WHERE status='SETTLED'),0)::text AS "deliverySettledPaise",
         (SELECT count(*)::int FROM orders o WHERE o."paymentStatus"='PAID'
            AND NOT EXISTS (SELECT 1 FROM financial_ledger_entries fle WHERE fle."orderId"=o.id AND fle."entryType"='PAYMENT_CAPTURED')) AS "discrepancyCount"`,
    );

    const runs = await this.db.q(
      `SELECT id, "reportDate", "upiCapturedPaise"::text, "codCollectedPaise"::text,
              "codPendingPaise"::text, "refundsProcessedPaise"::text,
              "pharmacyPayablePaise"::text, "pharmacySettledPaise"::text,
              "deliveryPayablePaise"::text, "deliverySettledPaise"::text,
              "discrepancyCount", notes, "createdAt"
         FROM reconciliation_runs
        ORDER BY "reportDate" DESC
        LIMIT 30`,
    );

    return { reportDate: targetDate, summary, runs };
  }

  async closeReconciliationDay(me: Principal, date: string, notes?: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Use YYYY-MM-DD format');
    }
    const { summary } = await this.getReconciliationSummary(date);
    return this.db.tx(async (c) => {
      const saved = (
        await c.query(
          `INSERT INTO reconciliation_runs
             ("reportDate","upiCapturedPaise","codCollectedPaise","codPendingPaise","refundsProcessedPaise","pharmacyPayablePaise","pharmacySettledPaise","deliveryPayablePaise","deliverySettledPaise","discrepancyCount",notes,"closedById")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT ("reportDate") DO UPDATE
             SET "upiCapturedPaise"=EXCLUDED."upiCapturedPaise",
                 "codCollectedPaise"=EXCLUDED."codCollectedPaise",
                 "codPendingPaise"=EXCLUDED."codPendingPaise",
                 "refundsProcessedPaise"=EXCLUDED."refundsProcessedPaise",
                 "pharmacyPayablePaise"=EXCLUDED."pharmacyPayablePaise",
                 "pharmacySettledPaise"=EXCLUDED."pharmacySettledPaise",
                 "deliveryPayablePaise"=EXCLUDED."deliveryPayablePaise",
                 "deliverySettledPaise"=EXCLUDED."deliverySettledPaise",
                 "discrepancyCount"=EXCLUDED."discrepancyCount",
                 notes=EXCLUDED.notes,
                 "closedById"=EXCLUDED."closedById"
           RETURNING id, "reportDate"`,
          [
            date,
            summary!.upiCapturedPaise,
            summary!.codCollectedPaise,
            summary!.codPendingPaise,
            summary!.refundsProcessedPaise,
            summary!.pharmacyPayablePaise,
            summary!.pharmacySettledPaise,
            summary!.deliveryPayablePaise,
            summary!.deliverySettledPaise,
            summary!.discrepancyCount,
            (notes ?? '').trim().slice(0, 400) || null,
            me.userId,
          ],
        )
      ).rows[0];
      await audit(c, {
        actorId: me.userId,
        action: 'reconciliation.close_day',
        entityType: 'reconciliation_run',
        entityId: saved.id,
        meta: { reportDate: date, discrepancyCount: summary!.discrepancyCount },
      });
      return saved;
    });
  }

  async getOrdersReportCsv() {
    const rows = await this.db.q<{
      id: string;
      status: string;
      paymentStatus: string;
      paymentMethod: string;
      isSplitOrder: boolean;
      subtotalPaise: string;
      deliveryFeePaise: string;
      totalPaise: string;
      fulfilmentCount: number;
      createdAt: Date;
    }>(
      `SELECT o.id, o.status, o."paymentStatus",
              CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                   THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
              o."isSplitOrder", o."subtotalPaise"::text, o."deliveryFeePaise"::text, o."totalPaise"::text,
              (SELECT count(*)::int FROM fulfilment_orders f WHERE f."orderId"=o.id AND f.status<>'REASSIGNED') AS "fulfilmentCount",
              o."createdAt"
         FROM orders o
        ORDER BY o."createdAt" DESC
        LIMIT 500`,
    );
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const inr = (p: string) => {
      const b = BigInt(p);
      return `${b / 100n}.${(b % 100n).toString().padStart(2, '0')}`;
    };
    const header = [
      'Order ID',
      'Date (ISO)',
      'Status',
      'Payment Method',
      'Payment Status',
      'Split Order',
      'Fulfilments',
      'Subtotal (INR)',
      'Delivery Fee (INR)',
      'Total (INR)',
    ].join(',');
    const lines = rows.map((r) =>
      [
        esc(r.id),
        esc(new Date(r.createdAt).toISOString()),
        esc(r.status),
        esc(r.paymentMethod),
        esc(r.paymentStatus),
        esc(r.isSplitOrder ? 'YES' : 'NO'),
        esc(r.fulfilmentCount),
        esc(inr(r.subtotalPaise)),
        esc(inr(r.deliveryFeePaise)),
        esc(inr(r.totalPaise)),
      ].join(','),
    );
    return [header, ...lines].join('\n');
  }
}
