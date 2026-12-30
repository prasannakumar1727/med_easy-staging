import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  allocateMultiPharmacyOrder,
  CandidatePharmacyListing,
  computeDeliveryPayout,
  computePharmacyPayout,
  DEFAULT_DELIVERY_SHARE_BPS,
  isValidUpiVpa,
  maskUpiVpa,
  PHARMACY_COMMISSION_BPS,
  RequestedMedicineItem,
} from '@med-easy/shared';
import { Db, Tx } from '../../database/db';
import { AppError, badRequest, forbidden, notFound } from '../../common/errors';
import { audit } from '../../common/audit';
import { uuid } from '../../common/validation';
import type { Principal } from '../../common/auth';

export const pharmacyOnboardingSchema = z.object({
  pharmacyName: z.string().trim().min(2).max(160),
  ownerName: z.string().trim().min(2).max(120),
  email: z.string().email().max(200).transform((s) => s.toLowerCase()),
  phone: z.string().regex(/^\+?[0-9]{10,13}$/, 'Enter a valid 10–13 digit phone number'),
  city: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^\d{6}$/, 'Enter a 6-digit PIN code'),
  servicePincodes: z.array(z.string().regex(/^\d{6}$/)).min(1).max(50),
  licenseNumber: z.string().trim().min(3).max(80),
  documentReference: z.string().trim().min(3).max(240),
  upiVpa: z.string().trim().min(5).max(320),
});

export const deliveryOnboardingSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().email().max(200).transform((s) => s.toLowerCase()),
  phone: z.string().regex(/^\+?[0-9]{10,13}$/, 'Enter a valid 10–13 digit phone number'),
  city: z.string().trim().min(2).max(80),
  vehicleType: z.enum(['BICYCLE', 'TWO_WHEELER', 'THREE_WHEELER', 'VAN']),
  identityDocRef: z.string().trim().min(3).max(240),
  upiVpa: z.string().trim().min(5).max(320),
});

export const updatePayoutSchema = z.object({
  entityType: z.enum(['PHARMACY', 'DELIVERY_PARTNER']),
  entityId: uuid.optional(),
  upiVpa: z.string().trim().min(5).max(320),
  accountHolderName: z.string().trim().min(2).max(120),
});

export const planFulfilmentSchema = z.object({
  pincode: z.string().regex(/^\d{6}$/),
  items: z
    .array(
      z.object({
        medicineId: uuid,
        quantity: z.number().int().min(1).max(20),
      }),
    )
    .min(1)
    .max(30),
});

function assertValidVpa(vpa: string) {
  if (!isValidUpiVpa(vpa)) {
    throw badRequest(
      'INVALID_UPI_VPA',
      'Enter a valid complete UPI ID including the @handle (for example name@okicici)',
    );
  }
}

@Injectable()
export class SettlementsService {
  constructor(private db: Db) {}

  // ── Onboarding applications (admin review required, never auto-approved) ───
  async submitPharmacyOnboarding(
    applicantUserId: string | null,
    input: z.infer<typeof pharmacyOnboardingSchema>,
  ) {
    assertValidVpa(input.upiVpa);
    const row = await this.db.one<{ id: string; status: string; createdAt: Date }>(
      `INSERT INTO pharmacy_onboarding_applications
         ("applicantUserId","pharmacyName","ownerName",email,phone,city,pincode,"servicePincodes","licenseNumber","documentReference","upiVpa",status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'PENDING_REVIEW')
       RETURNING id, status, "createdAt"`,
      [
        applicantUserId,
        input.pharmacyName,
        input.ownerName,
        input.email,
        input.phone,
        input.city,
        input.pincode,
        Array.from(new Set(input.servicePincodes)),
        input.licenseNumber,
        input.documentReference,
        input.upiVpa,
      ],
    );
    await audit(this.db, {
      actorId: applicantUserId ?? undefined,
      action: 'onboarding.pharmacy_submit',
      entityType: 'pharmacy_onboarding',
      entityId: row!.id,
      meta: { upiVpaMasked: maskUpiVpa(input.upiVpa) },
    });
    return {
      applicationId: row!.id,
      status: row!.status,
      upiVpaMasked: maskUpiVpa(input.upiVpa),
      createdAt: row!.createdAt,
    };
  }

  async submitDeliveryOnboarding(
    applicantUserId: string | null,
    input: z.infer<typeof deliveryOnboardingSchema>,
  ) {
    assertValidVpa(input.upiVpa);
    const row = await this.db.one<{ id: string; status: string; createdAt: Date }>(
      `INSERT INTO delivery_onboarding_applications
         ("applicantUserId","fullName",email,phone,city,"vehicleType","identityDocRef","upiVpa",status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING_REVIEW')
       RETURNING id, status, "createdAt"`,
      [
        applicantUserId,
        input.fullName,
        input.email,
        input.phone,
        input.city,
        input.vehicleType,
        input.identityDocRef,
        input.upiVpa,
      ],
    );
    await audit(this.db, {
      actorId: applicantUserId ?? undefined,
      action: 'onboarding.delivery_submit',
      entityType: 'delivery_onboarding',
      entityId: row!.id,
      meta: { upiVpaMasked: maskUpiVpa(input.upiVpa) },
    });
    return {
      applicationId: row!.id,
      status: row!.status,
      upiVpaMasked: maskUpiVpa(input.upiVpa),
      createdAt: row!.createdAt,
    };
  }

  // ── Authenticated UPI Payout Accounts (masked in lists, owner-only access) ─
  async getMyPayoutAccounts(me: Principal) {
    const accounts: Array<{
      id: string;
      entityType: string;
      entityId: string;
      accountHolderName: string;
      upiVpaMasked: string | null;
      verificationStatus: string;
      verificationNotes: string | null;
      verifiedAt: Date | null;
      updatedAt: Date;
    }> = [];

    if (
      me.roles.includes('PHARMACY_OWNER') ||
      me.roles.includes('PHARMACY_MANAGER')
    ) {
      const rows = await this.db.q<{
        id: string;
        entityType: string;
        entityId: string;
        accountHolderName: string;
        upiVpa: string;
        verificationStatus: string;
        verificationNotes: string | null;
        verifiedAt: Date | null;
        updatedAt: Date;
      }>(
        `SELECT id, "entityType", "entityId", "accountHolderName", "upiVpa", "verificationStatus", "verificationNotes", "verifiedAt", "updatedAt"
           FROM payout_accounts
          WHERE "entityType"='PHARMACY' AND "entityId"=ANY($1::uuid[])
          ORDER BY "updatedAt" DESC`,
        [me.pharmacyIds],
      );
      accounts.push(
        ...rows.map((r) => ({
          id: r.id,
          entityType: r.entityType,
          entityId: r.entityId,
          accountHolderName: r.accountHolderName,
          upiVpaMasked: maskUpiVpa(r.upiVpa),
          verificationStatus: r.verificationStatus,
          verificationNotes: r.verificationNotes,
          verifiedAt: r.verifiedAt,
          updatedAt: r.updatedAt,
        })),
      );
    }

    if (me.roles.includes('DELIVERY_PARTNER')) {
      const rows = await this.db.q<{
        id: string;
        entityType: string;
        entityId: string;
        accountHolderName: string;
        upiVpa: string;
        verificationStatus: string;
        verificationNotes: string | null;
        verifiedAt: Date | null;
        updatedAt: Date;
      }>(
        `SELECT id, "entityType", "entityId", "accountHolderName", "upiVpa", "verificationStatus", "verificationNotes", "verifiedAt", "updatedAt"
           FROM payout_accounts
          WHERE "entityType"='DELIVERY_PARTNER' AND "entityId"=$1`,
        [me.userId],
      );
      accounts.push(
        ...rows.map((r) => ({
          id: r.id,
          entityType: r.entityType,
          entityId: r.entityId,
          accountHolderName: r.accountHolderName,
          upiVpaMasked: maskUpiVpa(r.upiVpa),
          verificationStatus: r.verificationStatus,
          verificationNotes: r.verificationNotes,
          verifiedAt: r.verifiedAt,
          updatedAt: r.updatedAt,
        })),
      );
    }

    return accounts;
  }

  async upsertMyPayoutAccount(me: Principal, input: z.infer<typeof updatePayoutSchema>) {
    assertValidVpa(input.upiVpa);
    let targetEntityId: string;

    if (input.entityType === 'PHARMACY') {
      if (!me.roles.includes('PHARMACY_OWNER') && !me.roles.includes('PHARMACY_MANAGER')) {
        throw forbidden('Only a pharmacy owner or manager can update pharmacy payout UPI details');
      }
      const chosen = input.entityId ?? me.pharmacyIds[0];
      if (!chosen || !me.pharmacyIds.includes(chosen)) {
        throw notFound('Pharmacy not found');
      }
      targetEntityId = chosen;
    } else {
      if (!me.roles.includes('DELIVERY_PARTNER')) {
        throw forbidden('Only a delivery partner can update partner payout UPI details');
      }
      targetEntityId = me.userId;
    }

    const row = await this.db.tx(async (c) => {
      const saved = (
        await c.query<{
          id: string;
          verificationStatus: string;
          updatedAt: Date;
        }>(
          `INSERT INTO payout_accounts ("entityType","entityId","ownerUserId","upiVpa","accountHolderName","verificationStatus","verifiedById","verifiedAt")
           VALUES ($1,$2,$3,$4,$5,'PENDING_VERIFICATION',NULL,NULL)
           ON CONFLICT ("entityType","entityId") DO UPDATE
             SET "upiVpa"=EXCLUDED."upiVpa",
                 "accountHolderName"=EXCLUDED."accountHolderName",
                 "ownerUserId"=EXCLUDED."ownerUserId",
                 "verificationStatus"='PENDING_VERIFICATION',
                 "verifiedById"=NULL,
                 "verifiedAt"=NULL,
                 "verificationNotes"=NULL,
                 "updatedAt"=now()
           RETURNING id, "verificationStatus", "updatedAt"`,
          [input.entityType, targetEntityId, me.userId, input.upiVpa, input.accountHolderName],
        )
      ).rows[0];
      await audit(c, {
        actorId: me.userId,
        action: 'payout_account.upsert',
        entityType: 'payout_account',
        entityId: saved.id,
        pharmacyId: input.entityType === 'PHARMACY' ? targetEntityId : undefined,
        meta: {
          entityType: input.entityType,
          upiVpaMasked: maskUpiVpa(input.upiVpa),
        },
      });
      return saved;
    });

    return {
      id: row.id,
      entityType: input.entityType,
      entityId: targetEntityId,
      upiVpaMasked: maskUpiVpa(input.upiVpa),
      verificationStatus: row.verificationStatus,
      updatedAt: row.updatedAt,
    };
  }

  // ── Accrual helpers called inside OrdersService.deliveryUpdate transaction ─
  static async accrueForDeliveredFulfilment(
    c: Tx,
    params: {
      orderId: string;
      fulfilmentId: string;
      pharmacyId: string;
      deliveryId: string;
      partnerId: string;
      deliveryFeePaise: string;
      subsidyPaise?: string;
    },
  ) {
    // Medicine subtotal strictly from ACTIVE order_items belonging to THIS fulfilment (NEVER includes delivery fee!).
    const subRow = (
      await c.query<{ subtotal: string }>(
        `SELECT COALESCE(sum("totalPaise"),0)::text AS subtotal
           FROM order_items
          WHERE "fulfilmentId"=$1 AND "itemStatus"='ACTIVE'`,
        [params.fulfilmentId],
      )
    ).rows[0];
    const payout = computePharmacyPayout(subRow.subtotal, PHARMACY_COMMISSION_BPS);

    const phAcc = (
      await c.query<{ upiVpa: string }>(
        `SELECT "upiVpa" FROM payout_accounts WHERE "entityType"='PHARMACY' AND "entityId"=$1`,
        [params.pharmacyId],
      )
    ).rows[0];

    await c.query(
      `INSERT INTO pharmacy_settlements
         ("orderId","fulfilmentId","pharmacyId","medicineSubtotalPaise","commissionBps","deductionPaise","netPayablePaise","payoutVpaMasked",status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING_SETTLEMENT')
       ON CONFLICT ("fulfilmentId") DO NOTHING`,
      [
        params.orderId,
        params.fulfilmentId,
        params.pharmacyId,
        payout.medicineSubtotalPaise,
        payout.commissionBps,
        payout.deductionPaise,
        payout.netPayablePaise,
        maskUpiVpa(phAcc?.upiVpa),
      ],
    );

    await c.query(
      `UPDATE fulfilment_orders SET "medicineSubtotalPaise"=$2, "updatedAt"=now() WHERE id=$1`,
      [params.fulfilmentId, payout.medicineSubtotalPaise],
    );

    // Separate delivery partner earning from the fulfilment's ALLOCATED delivery fee (+ explicit subsidy).
    // NO 5% pharmacy deduction is ever applied to delivery partner earnings!
    const subsidy = BigInt(params.subsidyPaise ?? '0');
    const partnerPayoutPaise = computeDeliveryPayout(
      params.deliveryFeePaise,
      DEFAULT_DELIVERY_SHARE_BPS,
      subsidy,
    );
    const delAcc = (
      await c.query<{ upiVpa: string }>(
        `SELECT "upiVpa" FROM payout_accounts WHERE "entityType"='DELIVERY_PARTNER' AND "entityId"=$1`,
        [params.partnerId],
      )
    ).rows[0];

    await c.query(
      `INSERT INTO delivery_settlements
         ("orderId","fulfilmentId","deliveryId","partnerId","deliveryFeePaise","subsidyPaise","payoutPaise","payoutVpaMasked",status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING_SETTLEMENT')
       ON CONFLICT ("fulfilmentId") DO NOTHING`,
      [
        params.orderId,
        params.fulfilmentId,
        params.deliveryId,
        params.partnerId,
        params.deliveryFeePaise,
        subsidy.toString(),
        partnerPayoutPaise,
        maskUpiVpa(delAcc?.upiVpa),
      ],
    );
  }

  /**
   * Adjusts accrued pharmacy and (only if delivery fee refunded) delivery partner settlements
   * inside the refund approval transaction. Always writes immutable ledger adjustment entries.
   */
  static async adjustForRefund(
    c: Tx,
    params: {
      orderId: string;
      refundId: string;
      fulfilmentId: string | null;
      medicineRefundPaise: string;
      deliveryRefundPaise: string;
      isFullRefund: boolean;
    },
  ) {
    const medRefund = BigInt(params.medicineRefundPaise);
    const delRefund = BigInt(params.deliveryRefundPaise);

    // 1. Pharmacy settlement adjustment(s)
    const phRows = params.fulfilmentId
      ? (
          await c.query<{
            id: string;
            fulfilmentId: string;
            commissionBps: number;
            netPayablePaise: string;
            adjustmentPaise: string;
            status: string;
          }>(
            `SELECT id, "fulfilmentId", "commissionBps", "netPayablePaise"::text, "adjustmentPaise"::text, status
               FROM pharmacy_settlements WHERE "fulfilmentId"=$1 FOR UPDATE`,
            [params.fulfilmentId],
          )
        ).rows
      : (
          await c.query<{
            id: string;
            fulfilmentId: string;
            commissionBps: number;
            netPayablePaise: string;
            adjustmentPaise: string;
            status: string;
          }>(
            `SELECT id, "fulfilmentId", "commissionBps", "netPayablePaise"::text, "adjustmentPaise"::text, status
               FROM pharmacy_settlements WHERE "orderId"=$1 FOR UPDATE`,
            [params.orderId],
          )
        ).rows;

    for (const ps of phRows) {
      if (ps.status === 'REVERSED') continue;
      const currentNet = BigInt(ps.netPayablePaise) + BigInt(ps.adjustmentPaise);
      if (currentNet <= 0n) continue;
      const rawDelta = params.isFullRefund || !params.fulfilmentId
        ? currentNet
        : BigInt(computePharmacyPayout(medRefund, BigInt(ps.commissionBps)).netPayablePaise);
      const reversal = rawDelta > currentNet ? currentNet : rawDelta;
      if (reversal <= 0n) continue;

      const nextAdjustment = BigInt(ps.adjustmentPaise) - reversal;
      const fullyReversed = BigInt(ps.netPayablePaise) + nextAdjustment === 0n;
      const nextStatus =
        ps.status === 'SETTLED'
          ? 'SETTLED' // already paid out externally: keep SETTLED with negative adjustmentPaise clawback visible
          : fullyReversed
            ? 'REVERSED'
            : ps.status;

      await c.query(
        `UPDATE pharmacy_settlements
            SET "adjustmentPaise"=$2, status=$3, "updatedAt"=now(),
                notes=CONCAT_WS(' | ', notes, $4::text)
          WHERE id=$1`,
        [
          ps.id,
          nextAdjustment.toString(),
          nextStatus,
          `Refund ${params.refundId} adjustment -${reversal.toString()}p`,
        ],
      );
      await c.query(
        `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
         VALUES ($1,'PHARMACY_SETTLEMENT_ADJUSTMENT',$2,$3)`,
        [
          params.orderId,
          reversal.toString(),
          `Pharmacy settlement reversal for refund ${params.refundId} (fulfilment ${ps.fulfilmentId})`,
        ],
      );
    }

    // 2. Delivery settlement adjustment — ONLY when delivery compensation is actually affected!
    if (delRefund > 0n) {
      const delRows = params.fulfilmentId
        ? (
            await c.query<{
              id: string;
              fulfilmentId: string;
              payoutPaise: string;
              adjustmentPaise: string;
              status: string;
            }>(
              `SELECT id, "fulfilmentId", "payoutPaise"::text, "adjustmentPaise"::text, status
                 FROM delivery_settlements WHERE "fulfilmentId"=$1 FOR UPDATE`,
              [params.fulfilmentId],
            )
          ).rows
        : (
            await c.query<{
              id: string;
              fulfilmentId: string;
              payoutPaise: string;
              adjustmentPaise: string;
              status: string;
            }>(
              `SELECT id, "fulfilmentId", "payoutPaise"::text, "adjustmentPaise"::text, status
                 FROM delivery_settlements WHERE "orderId"=$1 FOR UPDATE`,
              [params.orderId],
            )
          ).rows;

      for (const ds of delRows) {
        if (ds.status === 'REVERSED') continue;
        const currentNet = BigInt(ds.payoutPaise) + BigInt(ds.adjustmentPaise);
        if (currentNet <= 0n) continue;
        const reversal = params.isFullRefund || delRefund >= currentNet ? currentNet : delRefund;
        const nextAdjustment = BigInt(ds.adjustmentPaise) - reversal;
        const fullyReversed = BigInt(ds.payoutPaise) + nextAdjustment === 0n;
        const nextStatus =
          ds.status === 'SETTLED' ? 'SETTLED' : fullyReversed ? 'REVERSED' : ds.status;

        await c.query(
          `UPDATE delivery_settlements
              SET "adjustmentPaise"=$2, status=$3, "updatedAt"=now(),
                  notes=CONCAT_WS(' | ', notes, $4::text)
            WHERE id=$1`,
          [
            ds.id,
            nextAdjustment.toString(),
            nextStatus,
            `Refund ${params.refundId} delivery adjustment -${reversal.toString()}p`,
          ],
        );
        await c.query(
          `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
           VALUES ($1,'DELIVERY_SETTLEMENT_ADJUSTMENT',$2,$3)`,
          [
            params.orderId,
            reversal.toString(),
            `Delivery settlement reversal for refund ${params.refundId} (fulfilment ${ds.fulfilmentId})`,
          ],
        );
      }
    }
  }

  // ── Pharmacy Earnings / Income Audit (strictly scoped to me.pharmacyIds) ───
  async getPharmacyEarnings(me: Principal, from?: string, to?: string) {
    if (!me.roles.includes('PHARMACY_OWNER') && !me.roles.includes('PHARMACY_MANAGER')) {
      throw forbidden('Only a pharmacy owner or manager can view pharmacy earnings');
    }
    const fromIso = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? `${from}T00:00:00+05:30` : null;
    const toIso = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? `${to}T23:59:59+05:30` : null;

    const rows = await this.db.q<{
      id: string;
      orderId: string;
      fulfilmentId: string;
      pharmacyId: string;
      pharmacyName: string;
      medicineSubtotalPaise: string;
      commissionBps: number;
      deductionPaise: string;
      netPayablePaise: string;
      adjustmentPaise: string;
      status: string;
      settlementRef: string | null;
      payoutVpaMasked: string | null;
      settledAt: Date | null;
      createdAt: Date;
      items: string;
    }>(
      `SELECT ps.id, ps."orderId", ps."fulfilmentId", ps."pharmacyId", p.name AS "pharmacyName",
              ps."medicineSubtotalPaise"::text, ps."commissionBps", ps."deductionPaise"::text,
              ps."netPayablePaise"::text, ps."adjustmentPaise"::text,
              ps.status, ps."settlementRef", ps."payoutVpaMasked", ps."settledAt", ps."createdAt",
              COALESCE((SELECT string_agg(oi.quantity || '× ' || oi."medicineName", ', ')
                          FROM order_items oi WHERE oi."fulfilmentId"=ps."fulfilmentId"), '') AS items
         FROM pharmacy_settlements ps
         JOIN pharmacies p ON p.id=ps."pharmacyId"
        WHERE ps."pharmacyId"=ANY($1::uuid[])
          AND ($2::timestamptz IS NULL OR ps."createdAt" >= $2)
          AND ($3::timestamptz IS NULL OR ps."createdAt" <= $3)
        ORDER BY ps."createdAt" DESC
        LIMIT 200`,
      [me.pharmacyIds, fromIso, toIso],
    );

    let totalMedicineValue = 0n;
    let totalDeduction = 0n;
    let totalNetEarnings = 0n;
    let pendingSettlement = 0n;
    let completedSettlement = 0n;
    for (const r of rows) {
      if (r.status === 'REVERSED') continue;
      const net = BigInt(r.netPayablePaise) + BigInt(r.adjustmentPaise);
      totalMedicineValue += BigInt(r.medicineSubtotalPaise);
      totalDeduction += BigInt(r.deductionPaise);
      totalNetEarnings += net;
      if (r.status === 'SETTLED') completedSettlement += net;
      else pendingSettlement += net;
    }

    return {
      commissionBps: Number(PHARMACY_COMMISSION_BPS),
      policyNote:
        'Pharmacy payout equals 95% of eligible fulfilled medicine subtotal. Delivery charges are strictly excluded from the 5% deduction.',
      summary: {
        totalMedicineValuePaise: totalMedicineValue.toString(),
        totalDeductionPaise: totalDeduction.toString(),
        totalNetEarningsPaise: totalNetEarnings.toString(),
        pendingSettlementPaise: pendingSettlement.toString(),
        completedSettlementPaise: completedSettlement.toString(),
        transactionCount: rows.length,
      },
      transactions: rows,
    };
  }

  // ── Delivery Partner Earnings (strictly scoped to me.userId) ───────────────
  async getDeliveryEarnings(me: Principal, from?: string, to?: string) {
    if (!me.roles.includes('DELIVERY_PARTNER')) {
      throw forbidden('Only a delivery partner can view delivery earnings');
    }
    const fromIso = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? `${from}T00:00:00+05:30` : null;
    const toIso = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? `${to}T23:59:59+05:30` : null;

    const rows = await this.db.q<{
      id: string;
      orderId: string;
      fulfilmentId: string;
      deliveryFeePaise: string;
      subsidyPaise: string;
      payoutPaise: string;
      adjustmentPaise: string;
      status: string;
      settlementRef: string | null;
      payoutVpaMasked: string | null;
      settledAt: Date | null;
      createdAt: Date;
      city: string;
      pincode: string;
    }>(
      `SELECT ds.id, ds."orderId", ds."fulfilmentId", ds."deliveryFeePaise"::text,
              ds."subsidyPaise"::text, ds."payoutPaise"::text, ds."adjustmentPaise"::text,
              ds.status, ds."settlementRef", ds."payoutVpaMasked",
              ds."settledAt", ds."createdAt", a.city, a.pincode
         FROM delivery_settlements ds
         LEFT JOIN order_addresses a ON a."orderId"=ds."orderId"
        WHERE ds."partnerId"=$1
          AND ($2::timestamptz IS NULL OR ds."createdAt" >= $2)
          AND ($3::timestamptz IS NULL OR ds."createdAt" <= $3)
        ORDER BY ds."createdAt" DESC
        LIMIT 200`,
      [me.userId, fromIso, toIso],
    );

    let totalEarned = 0n;
    let pendingPayout = 0n;
    let completedPayout = 0n;
    for (const r of rows) {
      if (r.status === 'REVERSED') continue;
      const amt = BigInt(r.payoutPaise) + BigInt(r.adjustmentPaise);
      if (amt <= 0n) continue;
      totalEarned += amt;
      if (r.status === 'SETTLED') completedPayout += amt;
      else pendingPayout += amt;
    }

    return {
      policyNote:
        'Delivery partner compensation is allocated from the parent order delivery fee across fulfilments (plus any explicit platform subsidy). Total allocation never exceeds the parent fee unless subsidized. The 5% pharmacy commission is NEVER deducted from delivery partner earnings.',
      summary: {
        completedDeliveries: rows.length,
        totalEarnedPaise: totalEarned.toString(),
        pendingPayoutPaise: pendingPayout.toString(),
        completedPayoutPaise: completedPayout.toString(),
      },
      payouts: rows,
    };
  }

  // ── Admin Payout Verification & Settlement Processing ──────────────────────
  async listAdminSettlements(demoOnly = false) {
    const pharmacy = await this.db.q(
      `SELECT ps.id, ps."orderId", ps."pharmacyId", p.name AS "pharmacyName",
              ps."medicineSubtotalPaise"::text, ps."commissionBps",
              ps."deductionPaise"::text, ps."netPayablePaise"::text,
              ps.status, ps."settlementRef", ps."payoutVpaMasked", ps."settledAt", ps."createdAt"
         FROM pharmacy_settlements ps
         JOIN pharmacies p ON p.id=ps."pharmacyId"
        WHERE (NOT $1 OR EXISTS (SELECT 1 FROM demo_record_registry d
                 WHERE d."entityType"='pharmacies' AND d."entityId"=ps."pharmacyId"))
        ORDER BY CASE WHEN ps.status='PENDING_SETTLEMENT' THEN 0 ELSE 1 END, ps."createdAt" DESC
        LIMIT 100`,
      [demoOnly],
    );
    const delivery = await this.db.q(
      `SELECT ds.id, ds."orderId", ds."partnerId", u."fullName" AS "partnerName",
              ds."deliveryFeePaise"::text, ds."payoutPaise"::text,
              ds.status, ds."settlementRef", ds."payoutVpaMasked", ds."settledAt", ds."createdAt"
         FROM delivery_settlements ds
         JOIN users u ON u.id=ds."partnerId"
        WHERE (NOT $1 OR EXISTS (SELECT 1 FROM demo_record_registry d
                 WHERE d."entityType"='users' AND d."entityId"=ds."partnerId"))
        ORDER BY CASE WHEN ds.status='PENDING_SETTLEMENT' THEN 0 ELSE 1 END, ds."createdAt" DESC
        LIMIT 100`,
      [demoOnly],
    );
    const payoutAccounts = await this.db.q<{
      id: string;
      entityType: string;
      entityId: string;
      accountHolderName: string;
      upiVpa: string;
      verificationStatus: string;
      verificationNotes: string | null;
      verifiedAt: Date | null;
      updatedAt: Date;
    }>(
      `SELECT id, "entityType", "entityId", "accountHolderName", "upiVpa",
              "verificationStatus", "verificationNotes", "verifiedAt", "updatedAt"
         FROM payout_accounts
        WHERE (NOT $1 OR EXISTS (SELECT 1 FROM demo_record_registry d
                 WHERE d."entityType" IN ('pharmacies','users') AND d."entityId"=payout_accounts."entityId"))
        ORDER BY CASE WHEN "verificationStatus"='PENDING_VERIFICATION' THEN 0 ELSE 1 END, "updatedAt" DESC
        LIMIT 100`,
      [demoOnly],
    );
    return {
      pharmacy,
      delivery,
      payoutAccounts: payoutAccounts.map((a) => ({
        id: a.id,
        entityType: a.entityType,
        entityId: a.entityId,
        accountHolderName: a.accountHolderName,
        upiVpaMasked: maskUpiVpa(a.upiVpa),
        verificationStatus: a.verificationStatus,
        verificationNotes: a.verificationNotes,
        verifiedAt: a.verifiedAt,
        updatedAt: a.updatedAt,
      })),
    };
  }

  async listAdminOnboarding(demoOnly = false) {
    // Applications are public submissions: the demo admin only sees synthetic-domain ones.
    const pharmacies = await this.db.q<{
      id: string;
      pharmacyName: string;
      ownerName: string;
      email: string;
      city: string;
      pincode: string;
      licenseNumber: string;
      upiVpa: string;
      status: string;
      createdAt: Date;
    }>(
      `SELECT id, "pharmacyName", "ownerName", email, city, pincode, "licenseNumber", "upiVpa", status, "createdAt"
         FROM pharmacy_onboarding_applications
        WHERE (NOT $1 OR lower(email) LIKE '%@demo.medeasy.test')
        ORDER BY "createdAt" DESC LIMIT 50`,
      [demoOnly],
    );
    const delivery = await this.db.q<{
      id: string;
      fullName: string;
      email: string;
      city: string;
      vehicleType: string;
      upiVpa: string;
      status: string;
      createdAt: Date;
    }>(
      `SELECT id, "fullName", email, city, "vehicleType", "upiVpa", status, "createdAt"
         FROM delivery_onboarding_applications
        WHERE (NOT $1 OR lower(email) LIKE '%@demo.medeasy.test')
        ORDER BY "createdAt" DESC LIMIT 50`,
      [demoOnly],
    );
    return {
      pharmacies: pharmacies.map((p) => ({ ...p, upiVpa: undefined, upiVpaMasked: maskUpiVpa(p.upiVpa) })),
      delivery: delivery.map((d) => ({ ...d, upiVpa: undefined, upiVpaMasked: maskUpiVpa(d.upiVpa) })),
    };
  }

  async verifyPayoutAccount(
    me: Principal,
    id: string,
    decision: 'VERIFIED' | 'REJECTED',
    notes?: string,
  ) {
    const r = await this.db.tx(async (c) => {
      const updated = (
        await c.query<{ id: string; entityType: string; entityId: string }>(
          `UPDATE payout_accounts
              SET "verificationStatus"=$2, "verificationNotes"=$3, "verifiedById"=$4, "verifiedAt"=now(), "updatedAt"=now()
            WHERE id=$1
          RETURNING id, "entityType", "entityId"`,
          [id, decision, (notes ?? '').trim().slice(0, 300) || null, me.userId],
        )
      ).rows[0];
      if (!updated) throw notFound('Payout account not found');
      await audit(c, {
        actorId: me.userId,
        action: `payout_account.${decision.toLowerCase()}`,
        entityType: 'payout_account',
        entityId: id,
        meta: { entityType: updated.entityType },
      });
      return updated;
    });
    return { verified: decision === 'VERIFIED', status: decision, id: r.id };
  }

  async settlePharmacy(me: Principal, id: string, settlementRef: string, notes?: string) {
    const ref = settlementRef.trim();
    if (ref.length < 4 || ref.length > 80) {
      throw badRequest('SETTLEMENT_REF_REQUIRED', 'A valid external payout reference (4-80 chars) is required');
    }
    return this.db.tx(async (c) => {
      const row = (
        await c.query<{
          id: string;
          orderId: string;
          pharmacyId: string;
          netPayablePaise: string;
          adjustmentPaise: string;
          status: string;
        }>(
          `SELECT id, "orderId", "pharmacyId", "netPayablePaise"::text, "adjustmentPaise"::text, status
             FROM pharmacy_settlements WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!row) throw notFound('Pharmacy settlement not found');
      if (row.status === 'SETTLED') {
        throw new AppError(409, 'ALREADY_SETTLED', 'This settlement has already been completed');
      }
      if (row.status !== 'PENDING_SETTLEMENT' && row.status !== 'ACCRUED') {
        throw new AppError(409, 'STATE_CONFLICT', 'Settlement is not eligible for payout');
      }
      const payoutAcc = (
        await c.query<{ verificationStatus: string; upiVpa: string }>(
          `SELECT "verificationStatus", "upiVpa" FROM payout_accounts WHERE "entityType"='PHARMACY' AND "entityId"=$1`,
          [row.pharmacyId],
        )
      ).rows[0];
      if (!payoutAcc || payoutAcc.verificationStatus !== 'VERIFIED') {
        throw new AppError(
          409,
          'PAYOUT_UPI_UNVERIFIED',
          'A verified pharmacy UPI payout destination is required before marking settled',
        );
      }
      const net = BigInt(row.netPayablePaise) + BigInt(row.adjustmentPaise);
      await c.query(
        `UPDATE pharmacy_settlements
            SET status='SETTLED', "settlementRef"=$2, "payoutVpaMasked"=$3, "settledById"=$4, "settledAt"=now(), notes=$5, "updatedAt"=now()
          WHERE id=$1`,
        [id, ref, maskUpiVpa(payoutAcc.upiVpa), me.userId, (notes ?? '').trim().slice(0, 300) || null],
      );
      await c.query(
        `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
         VALUES ($1,'PHARMACY_SETTLEMENT',$2,$3)`,
        [row.orderId, `-${net.toString()}`, `Pharmacy payout ${ref}`],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'settlement.pharmacy_settled',
        entityType: 'pharmacy_settlement',
        entityId: id,
        pharmacyId: row.pharmacyId,
        meta: { settlementRef: ref, netPaise: net.toString() },
      });
      return { settled: true, settlementRef: ref };
    });
  }

  async settleDelivery(me: Principal, id: string, settlementRef: string, notes?: string) {
    const ref = settlementRef.trim();
    if (ref.length < 4 || ref.length > 80) {
      throw badRequest('SETTLEMENT_REF_REQUIRED', 'A valid external payout reference (4-80 chars) is required');
    }
    return this.db.tx(async (c) => {
      const row = (
        await c.query<{
          id: string;
          orderId: string;
          partnerId: string;
          payoutPaise: string;
          adjustmentPaise: string;
          status: string;
        }>(
          `SELECT id, "orderId", "partnerId", "payoutPaise"::text, "adjustmentPaise"::text, status
             FROM delivery_settlements WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (!row) throw notFound('Delivery settlement not found');
      if (row.status === 'SETTLED') {
        throw new AppError(409, 'ALREADY_SETTLED', 'This delivery payout has already been completed');
      }
      if (row.status === 'REVERSED') {
        throw new AppError(409, 'STATE_CONFLICT', 'This delivery payout has been reversed');
      }
      const payoutAcc = (
        await c.query<{ verificationStatus: string; upiVpa: string }>(
          `SELECT "verificationStatus", "upiVpa" FROM payout_accounts WHERE "entityType"='DELIVERY_PARTNER' AND "entityId"=$1`,
          [row.partnerId],
        )
      ).rows[0];
      if (!payoutAcc || payoutAcc.verificationStatus !== 'VERIFIED') {
        throw new AppError(
          409,
          'PAYOUT_UPI_UNVERIFIED',
          'A verified delivery partner UPI payout destination is required before marking settled',
        );
      }
      const netPayout = BigInt(row.payoutPaise) + BigInt(row.adjustmentPaise);
      if (netPayout <= 0n) {
        throw new AppError(409, 'STATE_CONFLICT', 'No positive payout balance remains to settle');
      }
      await c.query(
        `UPDATE delivery_settlements
            SET status='SETTLED', "settlementRef"=$2, "payoutVpaMasked"=$3, "settledById"=$4, "settledAt"=now(), notes=$5, "updatedAt"=now()
          WHERE id=$1`,
        [id, ref, maskUpiVpa(payoutAcc.upiVpa), me.userId, (notes ?? '').trim().slice(0, 300) || null],
      );
      await c.query(
        `INSERT INTO financial_ledger_entries ("orderId","entryType","amountPaise",memo)
         VALUES ($1,'DELIVERY_SETTLEMENT',$2,$3)`,
        [row.orderId, `-${netPayout.toString()}`, `Delivery payout ${ref}`],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'settlement.delivery_settled',
        entityType: 'delivery_settlement',
        entityId: id,
        meta: { settlementRef: ref, payoutPaise: netPayout.toString() },
      });
      return { settled: true, settlementRef: ref };
    });
  }

  // ── Multi-pharmacy live allocation preview ─────────────────────────────────
  async planMultiPharmacy(input: z.infer<typeof planFulfilmentSchema>) {
    const medicineIds = Array.from(new Set(input.items.map((i) => i.medicineId)));
    const meds = await this.db.q<{ id: string; name: string }>(
      `SELECT id, name FROM medicines WHERE id=ANY($1::uuid[]) AND active`,
      [medicineIds],
    );
    const nameMap = new Map(meds.map((m) => [m.id, m.name]));
    const requested: RequestedMedicineItem[] = input.items.map((i) => ({
      medicineId: i.medicineId,
      name: nameMap.get(i.medicineId) ?? 'Unknown medicine',
      quantity: i.quantity,
    }));

    const rows = await this.db.q<CandidatePharmacyListing>(
      `SELECT p.id AS "pharmacyId", p.name AS "pharmacyName", p.city, p.pincode, p."servicePincodes",
              l.id AS "listingId", l."medicineId", l."pricePaise"::text, m."requiresRx",
              COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved")
                          FROM inventory_batches b
                         WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date),0)::int AS available
         FROM pharmacy_listings l
         JOIN pharmacies p ON p.id=l."pharmacyId"
         JOIN medicines m ON m.id=l."medicineId"
        WHERE l."medicineId"=ANY($1::uuid[])
          AND l.active AND m.active AND p."verificationStatus"='VERIFIED'`,
      [medicineIds],
    );

    return allocateMultiPharmacyOrder(requested, rows, input.pincode);
  }
}
