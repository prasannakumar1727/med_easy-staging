import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Me, Principal, Public, Requires } from '../../common/auth';
import { parse } from '../../common/validation';
import {
  deliveryOnboardingSchema,
  pharmacyOnboardingSchema,
  planFulfilmentSchema,
  SettlementsService,
  updatePayoutSchema,
} from './settlements.service';

const ok = <T>(data: T) => ({ data });

@Controller()
export class SettlementsController {
  constructor(private svc: SettlementsService) {}

  // ── Onboarding (Public submission, strictly admin-verified) ────────────────
  @Public()
  @Post('onboarding/pharmacy')
  @HttpCode(200)
  async onboardPharmacy(@Body() b: unknown) {
    return ok(
      await this.svc.submitPharmacyOnboarding(null, parse(pharmacyOnboardingSchema, b)),
    );
  }

  @Public()
  @Post('onboarding/delivery')
  @HttpCode(200)
  async onboardDelivery(@Body() b: unknown) {
    return ok(
      await this.svc.submitDeliveryOnboarding(null, parse(deliveryOnboardingSchema, b)),
    );
  }

  // ── Authenticated UPI Payout Accounts (masked display, owner-only) ─────────
  @Get('payouts/me')
  async myPayouts(@Me() me: Principal) {
    return ok(await this.svc.getMyPayoutAccounts(me));
  }

  @Put('payouts/me')
  async updateMyPayout(@Me() me: Principal, @Body() b: unknown) {
    return ok(await this.svc.upsertMyPayoutAccount(me, parse(updatePayoutSchema, b)));
  }

  // ── Pharmacy Earnings / Income Audit (95% of medicine subtotal ONLY) ───────
  @Requires('order.read.pharmacy')
  @Get('pharmacy/earnings')
  async pharmacyEarnings(
    @Me() me: Principal,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return ok(await this.svc.getPharmacyEarnings(me, from, to));
  }

  @Requires('order.read.pharmacy')
  @Get('pharmacy/earnings/statement.csv')
  async pharmacyStatementCsv(
    @Me() me: Principal,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res() res: Response,
  ) {
    const data = await this.svc.getPharmacyEarnings(me, from, to);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const toInr = (p: string) => {
      const b = BigInt(p);
      return `${b / 100n}.${(b % 100n).toString().padStart(2, '0')}`;
    };
    const header = [
      'Order ID',
      'Pharmacy',
      'Items',
      'Medicine Subtotal (INR)',
      '5% Deduction (INR)',
      'Net Payable (INR)',
      'Status',
      'Settlement Ref',
      'Date',
    ].join(',');
    const lines = data.transactions.map((t) =>
      [
        esc(t.orderId),
        esc(t.pharmacyName),
        esc(t.items),
        esc(toInr(t.medicineSubtotalPaise)),
        esc(toInr(t.deductionPaise)),
        esc(toInr((BigInt(t.netPayablePaise) + BigInt(t.adjustmentPaise)).toString())),
        esc(t.status),
        esc(t.settlementRef ?? ''),
        esc(new Date(t.createdAt).toISOString()),
      ].join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="medeasy-pharmacy-statement.csv"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end([header, ...lines].join('\n'));
  }

  // ── Delivery Partner Earnings (NO 5% pharmacy deduction) ───────────────────
  @Requires('delivery.read.assigned')
  @Get('delivery/earnings')
  async deliveryEarnings(
    @Me() me: Principal,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return ok(await this.svc.getDeliveryEarnings(me, from, to));
  }

  // ── Multi-pharmacy Allocation Preview ──────────────────────────────────────
  @Public()
  @Post('orders/plan-fulfilment')
  @HttpCode(200)
  async planFulfilment(@Body() b: unknown) {
    return ok(await this.svc.planMultiPharmacy(parse(planFulfilmentSchema, b)));
  }

  // ── Admin Settlements, Payout Verification & Onboarding Queue ──────────────
  @Requires('audit.view')
  @Get('admin/settlements')
  async adminSettlements(@Me() me: Principal) {
    return ok(await this.svc.listAdminSettlements(me.readOnlyDemo === true));
  }

  @Requires('audit.view')
  @Get('admin/onboarding')
  async adminOnboarding(@Me() me: Principal) {
    return ok(await this.svc.listAdminOnboarding(me.readOnlyDemo === true));
  }

  @Requires('pharmacy.approve')
  @Post('admin/payout-accounts/:id/verify')
  @HttpCode(200)
  async verifyPayout(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({
        decision: z.enum(['VERIFIED', 'REJECTED']),
        notes: z.string().max(300).optional(),
      }),
      b,
    );
    return ok(await this.svc.verifyPayoutAccount(me, id, x.decision, x.notes));
  }

  @Requires('refund.approve')
  @Post('admin/settlements/pharmacy/:id/settle')
  @HttpCode(200)
  async settlePharmacy(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({
        settlementRef: z.string().trim().min(4).max(80),
        notes: z.string().max(300).optional(),
      }),
      b,
    );
    return ok(await this.svc.settlePharmacy(me, id, x.settlementRef, x.notes));
  }

  @Requires('refund.approve')
  @Post('admin/settlements/delivery/:id/settle')
  @HttpCode(200)
  async settleDelivery(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({
        settlementRef: z.string().trim().min(4).max(80),
        notes: z.string().max(300).optional(),
      }),
      b,
    );
    return ok(await this.svc.settleDelivery(me, id, x.settlementRef, x.notes));
  }
}
