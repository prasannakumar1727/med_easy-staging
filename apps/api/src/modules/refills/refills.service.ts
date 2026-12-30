import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { estimateRunOut, reminderAt } from '@med-easy/shared';
import { Db } from '../../database/db';
import { AppError, notFound } from '../../common/errors';
import { uuid } from '../../common/validation';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import type { Principal } from '../../common/auth';

export const createPlanSchema = z.object({
  consentToReminders: z.literal(true),
  whatsappOptIn: z.boolean().default(false),
  items: z
    .array(
      z.object({
        medicineId: uuid,
        unitsSupplied: z.number().int().min(1).max(1000),
        unitsPerDay: z.number().min(0.1).max(20),
        lastRefillDate: z.string().datetime(),
      }),
    )
    .min(1)
    .max(10),
});
export const adjustSchema = z.object({ adjustmentDays: z.number().int().min(-60).max(60) });

@Injectable()
export class RefillsService {
  constructor(
    private db: Db,
    private wa: WhatsappService,
  ) {}

  async create(me: Principal, input: z.infer<typeof createPlanSchema>) {
    return this.db.tx(async (c) => {
      const ids = input.items.map((i) => i.medicineId);
      const ok = (
        await c.query(
          `SELECT id FROM medicines WHERE id = ANY($1::uuid[]) AND "isChronicEligible" AND active`,
          [ids],
        )
      ).rows;
      if (ok.length !== new Set(ids).size)
        throw new AppError(
          400,
          'NOT_ELIGIBLE',
          'One or more products are not eligible for refill reminders',
        );
      const plan = (
        await c.query<{ id: string }>(
          `INSERT INTO chronic_refill_plans ("customerId","whatsappOptIn") VALUES ($1,$2) RETURNING id`,
          [me.userId, input.whatsappOptIn],
        )
      ).rows[0];
      await c.query(
        `INSERT INTO user_consents ("userId",purpose,version,granted) VALUES ($1,'REFILL_REMINDERS','draft-1',true)`,
        [me.userId],
      );
      if (input.whatsappOptIn)
        await c.query(
          `INSERT INTO user_consents ("userId",purpose,version,granted) VALUES ($1,'WHATSAPP_REMINDERS','draft-1',true)`,
          [me.userId],
        );
      for (const i of input.items) {
        const last = new Date(i.lastRefillDate);
        const run = estimateRunOut({
          lastRefillAt: last,
          unitsSupplied: i.unitsSupplied,
          unitsPerDay: i.unitsPerDay,
        });
        await c.query(
          `INSERT INTO chronic_refill_items ("planId","medicineId","unitsSupplied","unitsPerDay","lastRefillAt","estimatedRunOut","nextReminderAt") VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [plan.id, i.medicineId, i.unitsSupplied, i.unitsPerDay, last, run, reminderAt(run)],
        );
      }
      return { planId: plan.id };
    });
  }
  async list(me: Principal) {
    return this.db.q(
      `SELECT i.id AS "itemId", p.id AS "planId", p.status AS "planStatus", p."whatsappOptIn", m.name, i."estimatedRunOut", i."nextReminderAt", i."adjustmentDays", i.active,
                             'Estimate based on the numbers you entered. It is a convenience reminder, not medical advice.' AS disclaimer
                        FROM chronic_refill_items i JOIN chronic_refill_plans p ON p.id=i."planId" JOIN medicines m ON m.id=i."medicineId"
                       WHERE p."customerId"=$1 AND p.status <> 'CANCELLED' ORDER BY i."estimatedRunOut"`,
      [me.userId],
    );
  }
  private async mine(c: Db, me: Principal, itemId: string) {
    const r = await c.one<{
      id: string;
      planId: string;
      unitsSupplied: number;
      unitsPerDay: number;
      lastRefillAt: Date;
      medicineId: string;
    }>(
      `SELECT i.id,i."planId",i."unitsSupplied",i."unitsPerDay",i."lastRefillAt",i."medicineId" FROM chronic_refill_items i JOIN chronic_refill_plans p ON p.id=i."planId" WHERE i.id=$1 AND p."customerId"=$2`,
      [itemId, me.userId],
    );
    if (!r) throw notFound('Refill item not found');
    return r;
  }
  /** Customer corrects the estimate (e.g. "I have 5 days left" => +/- adjustment). */
  async adjust(me: Principal, itemId: string, adjustmentDays: number) {
    const i = await this.mine(this.db, me, itemId);
    const run = estimateRunOut({
      lastRefillAt: i.lastRefillAt,
      unitsSupplied: i.unitsSupplied,
      unitsPerDay: Number(i.unitsPerDay),
      userAdjustmentDays: adjustmentDays,
    });
    await this.db.q(
      `UPDATE chronic_refill_items SET "adjustmentDays"=$2,"estimatedRunOut"=$3,"nextReminderAt"=$4 WHERE id=$1`,
      [itemId, adjustmentDays, run, reminderAt(run)],
    );
    await this.db.q(`INSERT INTO refill_events ("itemId",type) VALUES ($1,'ESTIMATE_CORRECTED')`, [
      itemId,
    ]);
  }
  async setPlanStatus(me: Principal, planId: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') {
    const r = await this.db.q<{ id: string }>(
      `UPDATE chronic_refill_plans SET status=$3 WHERE id=$1 AND "customerId"=$2 AND status <> 'CANCELLED' RETURNING id`,
      [planId, me.userId, status],
    );
    if (!r[0]) throw notFound('Refill plan not found');
  }
  async skip(me: Principal, itemId: string) {
    const i = await this.mine(this.db, me, itemId);
    await this.db.q(`UPDATE chronic_refill_items SET "nextReminderAt"=NULL WHERE id=$1`, [itemId]);
    await this.db.q(
      `UPDATE refill_reminders SET status='SKIPPED' WHERE "itemId"=$1 AND status='PENDING'`,
      [i.id],
    );
    await this.db.q(`INSERT INTO refill_events ("itemId",type) VALUES ($1,'SKIPPED')`, [itemId]);
  }
  /** "Refill now" never orders or charges. It returns the product so the customer can add it to the cart and confirm checkout themselves. */
  async refillNow(me: Principal, itemId: string) {
    const i = await this.mine(this.db, me, itemId);
    await this.db.q(`INSERT INTO refill_events ("itemId",type) VALUES ($1,'REFILL_NOW_CLICKED')`, [
      itemId,
    ]);
    return { medicineId: i.medicineId, nextStep: 'ADD_TO_CART_AND_CONFIRM', orderPlaced: false };
  }
  /** Called when the customer actually completes an order for this medicine: restarts the cycle. */
  async markRefilled(me: Principal, itemId: string, at = new Date()) {
    const i = await this.mine(this.db, me, itemId);
    const run = estimateRunOut({
      lastRefillAt: at,
      unitsSupplied: i.unitsSupplied,
      unitsPerDay: Number(i.unitsPerDay),
    });
    await this.db.q(
      `UPDATE chronic_refill_items SET "lastRefillAt"=$2,"adjustmentDays"=0,"estimatedRunOut"=$3,"nextReminderAt"=$4 WHERE id=$1`,
      [itemId, at, run, reminderAt(run, 3)],
    );
  }

  /** Idempotent scheduler tick: one reminder row per (item, cycle); a re-run never sends twice. */
  async runDueReminders(now = new Date()) {
    const due = await this.db.q<{
      id: string;
      estimatedRunOut: Date;
      whatsappOptIn: boolean;
      phone: string | null;
    }>(
      `SELECT i.id, i."estimatedRunOut",
              (p."whatsappOptIn" AND NOT EXISTS (
                SELECT 1 FROM demo_record_registry r
                 WHERE r.dataset='medeasy-demo-v1' AND r."entityType"='chronic_refill_plans' AND r."entityId"=p.id
              )) AS "whatsappOptIn",
              CASE WHEN EXISTS (
                SELECT 1 FROM demo_record_registry r
                 WHERE r.dataset='medeasy-demo-v1' AND r."entityType"='chronic_refill_plans' AND r."entityId"=p.id
              ) THEN NULL ELSE u.phone END AS phone
         FROM chronic_refill_items i JOIN chronic_refill_plans p ON p.id=i."planId" JOIN users u ON u.id=p."customerId"
        WHERE i.active AND p.status='ACTIVE' AND i."nextReminderAt" IS NOT NULL AND i."nextReminderAt" <= $1 LIMIT 200`,
      [now],
    );
    let sent = 0;
    for (const d of due) {
      const ins = await this.db.q<{ id: string }>(
        `INSERT INTO refill_reminders ("itemId","dueFor") VALUES ($1,$2) ON CONFLICT ("itemId","dueFor") DO NOTHING RETURNING id`,
        [d.id, d.estimatedRunOut],
      );
      await this.db.q(`UPDATE chronic_refill_items SET "nextReminderAt"=NULL WHERE id=$1`, [d.id]);
      if (!ins[0]) continue;
      let status = 'NOT_CONFIGURED';
      if (d.whatsappOptIn && d.phone) {
        // Generic text only: no medicine names or health details in the message preview.
        const r = await this.wa.send(
          d.phone,
          'refill_reminder_v1',
          'Med Easy: a refill reminder is ready for you. Open the app to review it. This is a convenience reminder, not medical advice.',
        );
        status = r.status === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'SENT';
      }
      await this.db.q(
        `UPDATE refill_reminders SET status=$2, "sentAt"=CASE WHEN $2='SENT' THEN now() END WHERE id=$1`,
        [ins[0].id, status],
      );
      sent++;
    }
    return { processed: due.length, sent };
  }
}
