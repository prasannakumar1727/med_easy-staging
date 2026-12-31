import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Me, Principal, Requires } from '../../common/auth';
import { parse } from '../../common/validation';
import { OrdersService } from '../orders/orders.service';
import { Env } from '../../config/env';
import {
  createTicketSchema,
  PilotService,
  updateTicketSchema,
} from './pilot.service';

const ok = <T>(data: T) => ({ data });

@Controller()
export class PilotController {
  constructor(
    private svc: PilotService,
    private orders: OrdersService,
    private env: Env,
  ) {}

  // ── Prescription clarification messages ──
  @Get('prescriptions/:id/messages')
  async rxMessages(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.svc.listPrescriptionMessages(me, id));
  }

  @Post('prescriptions/:id/messages')
  @HttpCode(200)
  async postRxMessage(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const { body } = parse(z.object({ body: z.string().trim().min(2).max(1000) }), b);
    return ok(await this.svc.postPrescriptionMessage(me, id, body));
  }

  // ── Customer support tickets ──
  @Post('support/tickets')
  @HttpCode(200)
  async createTicket(@Me() me: Principal, @Body() b: unknown) {
    return ok(await this.svc.createTicket(me, parse(createTicketSchema, b)));
  }

  @Get('support/tickets/mine')
  async myTickets(@Me() me: Principal) {
    return ok(await this.svc.listMyTickets(me));
  }

  @Requires('audit.view')
  @Get('admin/support/tickets')
  async adminTickets(@Me() me: Principal) {
    return ok(await this.svc.listAdminTickets(me.readOnlyDemo === true));
  }

  @Requires('audit.view')
  @Post('admin/support/tickets/:id/update')
  @HttpCode(200)
  async updateAdminTicket(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    return ok(await this.svc.updateAdminTicket(me, id, parse(updateTicketSchema, b)));
  }

  // ── Order notifications & retry ──
  @Get('notifications/mine')
  async myNotifications(@Me() me: Principal) {
    return ok(await this.svc.listMyNotifications(me));
  }

  @Requires('audit.view')
  @Get('admin/notifications')
  async adminNotifications(@Me() me: Principal) {
    return ok(await this.svc.listAdminNotifications(me.readOnlyDemo === true));
  }

  @Requires('audit.view')
  @Post('admin/notifications/:id/retry')
  @HttpCode(200)
  async retryNotification(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.svc.retryNotification(me, id));
  }

  // Failed delivery route is handled directly in DeliveryController (:id/fail) to avoid route shadowing.

  // ── Admin stale pending-payment expiry job trigger ──
  @Requires('audit.view')
  @Post('admin/jobs/expire-stale-orders')
  @HttpCode(200)
  async expireStaleOrders(@Body() b?: unknown) {
    const parsed = b
      ? parse(z.object({ maxAgeMinutes: z.number().int().min(5).max(1440).optional() }), b)
      : {};
    const mins = parsed.maxAgeMinutes ?? this.env.PENDING_PAYMENT_EXPIRY_MINUTES;
    return ok(await this.orders.expireStalePendingOrders(mins));
  }

  // ── Admin daily reconciliation & CSV report ──
  @Requires('audit.view')
  @Get('admin/reconciliation/summary')
  async reconciliationSummary(@Query('date') date?: string) {
    return ok(await this.svc.getReconciliationSummary(date));
  }

  @Requires('refund.approve')
  @Post('admin/reconciliation/close-day')
  @HttpCode(200)
  async closeDay(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        notes: z.string().max(400).optional(),
      }),
      b,
    );
    return ok(await this.svc.closeReconciliationDay(me, x.date, x.notes));
  }

  @Requires('audit.view')
  @Get('admin/reports/orders.csv')
  async ordersReportCsv(@Res() res: Response) {
    const csv = await this.svc.getOrdersReportCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="medeasy-orders-report.csv"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(csv);
  }
}
