import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Db } from '../database/db';
import { DEMO_MEDICINES } from '../database/demo-seed-data';
import { Env } from '../config/env';
import { DEMO_ADMIN_EMAIL, demoAdminEnabled } from '../common/demo-admin';
import { Me, Principal, Public, Requires } from '../common/auth';
import { AppError, badRequest, notFound } from '../common/errors';
import { audit } from '../common/audit';
import { paging, parse, uuid } from '../common/validation';
import { OrdersService, checkoutSchema } from './orders/orders.service';
import { PaymentsService } from './payments/payments.service';
import { WhatsappService } from './whatsapp/whatsapp.service';
import { PrescriptionsService } from './prescriptions/prescriptions.service';
import { RefillsService, adjustSchema, createPlanSchema } from './refills/refills.service';

const ok = <T>(data: T) => ({ data });
const cartItemSchema = z.object({ listingId: uuid, quantity: z.number().int().min(1).max(20) });
const guestCartSchema = z.object({ items: z.array(cartItemSchema).max(30) });
const demoCatalogueName = (column: 'name' | 'genericName') =>
  `CASE WHEN demo_catalogue."entityId" IS NULL THEN m."${column}" ELSE CASE demo_catalogue."fixtureKey" ${DEMO_MEDICINES.map(
    (medicine) => `WHEN '${medicine.key}' THEN '${medicine[column].replace(/'/g, "''")}'`,
  ).join(' ')} ELSE m."${column}" END END`;
const demoKeysMatching = (term: string) => {
  const t = term.toLowerCase();
  if (!t) return [];
  return DEMO_MEDICINES.filter((m) => `${m.name}\n${m.genericName}`.toLowerCase().includes(t)).map(
    (m) => m.key,
  );
};
const demoMedicineName = demoCatalogueName('name');
const demoMedicineGenericName = demoCatalogueName('genericName');

@Controller('system')
export class SystemController {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  @Public()
  @Get('demo-status')
  async demoStatus() {
    const row = await this.db.one<{ isDemo: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM demo_record_registry WHERE dataset='medeasy-demo-v1'
       ) AS "isDemo"`,
    );
    return ok({
      isDemo: row?.isDemo ?? false,
      readOnlyAdminEmail: demoAdminEnabled(this.env) ? DEMO_ADMIN_EMAIL : null,
      sharedPasswordIsPublic: this.env.NODE_ENV === 'development' || this.env.NODE_ENV === 'test',
    });
  }
}

@Controller('catalogue')
export class CatalogueController {
  constructor(private db: Db) {}
  @Public()
  @Get('categories')
  async categories() {
    return ok(
      await this.db.q(
        `SELECT c.id, c.name, count(m.id)::int AS "medicineCount"
           FROM medicine_categories c
           LEFT JOIN medicines m ON m."categoryId"=c.id AND m.active
          GROUP BY c.id
         HAVING count(m.id)>0
          ORDER BY c.name`,
      ),
    );
  }
  @Public()
  @Get('search')
  async search(@Query() q: unknown) {
    const { page, pageSize, ...rest } = parse(
      paging.extend({
        q: z.string().max(80).default(''),
        pincode: z
          .string()
          .regex(/^\d{6}$/)
          .optional(),
        categoryId: uuid.optional(),
      }),
      q,
    );
    const term = rest.q.replace(/[%_\\]/g, '').trim();
    const offset = (page - 1) * pageSize;
    // $1 pattern, $2 PIN, $3 category, $4 page size, $5 offset, $6 matching demo fixtures.
    const matches = `m.active AND ($3::uuid IS NULL OR m."categoryId"=$3) AND (
        $1 = '%%' OR m.name ILIKE $1 OR m."genericName" ILIKE $1
        OR m.id IN (SELECT "entityId" FROM demo_record_registry
                     WHERE dataset='medeasy-demo-v1' AND "entityType"='medicines'
                       AND "fixtureKey"=ANY($6::text[])))`;
    const rows = await this.db.q(
      `WITH market AS (
         SELECT l."medicineId",
                min(l."pricePaise") FILTER (WHERE stock.available>0)::text AS "fromPricePaise",
                count(*)::int AS "pharmacyCount",
                count(*) FILTER (WHERE stock.available>0)::int AS "availablePharmacyCount"
           FROM pharmacy_listings l
           JOIN pharmacies p ON p.id=l."pharmacyId"
           CROSS JOIN LATERAL (
             SELECT COALESCE(sum(b."quantityOnHand"-b."quantityReserved"),0)::int AS available
               FROM inventory_batches b
              WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date
           ) stock
          WHERE l.active AND p."verificationStatus"='VERIFIED'
            AND ($2::text IS NULL OR p.pincode=$2 OR $2=ANY(p."servicePincodes"))
          GROUP BY l."medicineId"
       ), hits AS (
         SELECT m.id, m.name, market."availablePharmacyCount" AS available
           FROM market JOIN medicines m ON m.id=market."medicineId"
          WHERE ${matches}
         UNION ALL
         (SELECT m.id, m.name, 0 FROM medicines m
           WHERE ${matches} AND NOT EXISTS (SELECT 1 FROM market WHERE market."medicineId"=m.id)
           ORDER BY m.name LIMIT $4::int + $5::int)
       ), paged AS (
         SELECT id, available, name FROM hits ORDER BY available DESC, name, id LIMIT $4 OFFSET $5
       )
       SELECT m.id, ${demoMedicineName} AS name,
              ${demoMedicineGenericName} AS "genericName",
              m.manufacturer, m."packSize", m."requiresRx", m."isChronicEligible",
              (m.source IS NOT NULL AND m."requiresRx") AS "rxUnverified",
              m."referencePricePaise"::text, m."imagePath",
              c.id AS "categoryId", c.name AS "categoryName",
              market."fromPricePaise", COALESCE(market."pharmacyCount",0)::int AS "pharmacyCount",
              COALESCE(market."availablePharmacyCount",0)::int AS "availablePharmacyCount"
         FROM paged
         JOIN medicines m ON m.id=paged.id
         LEFT JOIN medicine_categories c ON c.id=m."categoryId"
         LEFT JOIN demo_record_registry demo_catalogue
           ON demo_catalogue.dataset='medeasy-demo-v1'
          AND demo_catalogue."entityType"='medicines'
          AND demo_catalogue."entityId"=m.id
         LEFT JOIN market ON market."medicineId"=m.id
        ORDER BY paged.available DESC, paged.name, paged.id`,
      [
        `%${term}%`,
        rest.pincode ?? null,
        rest.categoryId ?? null,
        pageSize,
        offset,
        demoKeysMatching(term),
      ],
    );
    return ok({ items: rows, page, pageSize });
  }
  /** Prices a guest's browser-held cart from live listings. Stores nothing. */
  @Public()
  @Post('guest-cart')
  @HttpCode(200)
  async guestCart(@Body() b: unknown) {
    const { items } = parse(guestCartSchema, b);
    const rows = await this.db.q(
      `SELECT l.id AS "listingId",w.quantity,${demoMedicineName} AS name,m."requiresRx",
              p.name AS pharmacy,p."verificationStatus",l."pricePaise"::text,l."mrpPaise"::text,
              stock.available,
              (stock.available >= w.quantity) AS "availableForSale"
         FROM unnest($1::uuid[],$2::int[]) WITH ORDINALITY AS w(id,quantity,position)
         JOIN pharmacy_listings l ON l.id=w.id AND l.active
         JOIN pharmacies p ON p.id=l."pharmacyId" AND p."verificationStatus"='VERIFIED'
         JOIN medicines m ON m.id=l."medicineId" AND m.active
         LEFT JOIN demo_record_registry demo_catalogue
           ON demo_catalogue.dataset='medeasy-demo-v1'
          AND demo_catalogue."entityType"='medicines'
          AND demo_catalogue."entityId"=m.id
         CROSS JOIN LATERAL (
           SELECT COALESCE(sum(b."quantityOnHand"-b."quantityReserved"),0)::int AS available
             FROM inventory_batches b
            WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date
         ) stock
        ORDER BY w.position`,
      [items.map((i) => i.listingId), items.map((i) => i.quantity)],
    );
    return ok({ items: rows });
  }
  @Public()
  @Get('medicines/:id')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const m = await this.db.one(
      `SELECT m.id,${demoMedicineName} AS name,${demoMedicineGenericName} AS "genericName",
              m.manufacturer,m."packSize",m."requiresRx",m."isChronicEligible",
              (m.source IS NOT NULL AND m."requiresRx") AS "rxUnverified",
              m."referencePricePaise"::text,m."imagePath",m."imageAttribution",
              m."imageLicense",m."imageSourceUrl",
              c.name AS "categoryName"
         FROM medicines m
         LEFT JOIN medicine_categories c ON c.id=m."categoryId"
         LEFT JOIN demo_record_registry demo_catalogue
           ON demo_catalogue.dataset='medeasy-demo-v1'
          AND demo_catalogue."entityType"='medicines'
          AND demo_catalogue."entityId"=m.id
        WHERE m.id=$1 AND m.active`,
      [id],
    );
    if (!m) throw notFound('Medicine not found');
    // Listings are shown per pharmacy; no substitution suggestions are made.
    const listings = await this.db.q(
      `SELECT l.id AS "listingId", p.name AS pharmacy, p.city, p.pincode,
              l."pricePaise"::text, l."mrpPaise"::text,
              COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved") FROM inventory_batches b WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate" > current_date),0)::int AS available
         FROM pharmacy_listings l
         JOIN pharmacies p ON p.id=l."pharmacyId"
        WHERE l."medicineId"=$1 AND l.active AND p."verificationStatus"='VERIFIED'
        ORDER BY l."pricePaise",p.name`,
      [id],
    );
    return ok({ ...m, listings });
  }
}

@Controller('addresses')
export class AddressController {
  constructor(private db: Db) {}
  @Get() async list(@Me() me: Principal) {
    return ok(
      await this.db.q(`SELECT id,line1,line2,city,state,pincode FROM addresses WHERE "userId"=$1`, [
        me.userId,
      ]),
    );
  }
  @Post() async add(@Me() me: Principal, @Body() b: unknown) {
    const a = parse(
      z.object({
        line1: z.string().min(3).max(200),
        line2: z.string().max(200).optional(),
        city: z.string().min(2).max(80),
        pincode: z.string().regex(/^\d{6}$/),
      }),
      b,
    );
    return ok(
      await this.db.one(
        `INSERT INTO addresses ("userId",line1,line2,city,pincode) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [me.userId, a.line1, a.line2 ?? null, a.city, a.pincode],
      ),
    );
  }
}

@Controller('cart')
export class CartController {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  private async ensureCart(customerId: string) {
    const inserted = await this.db.one<{ id: string }>(
      `INSERT INTO customer_carts ("customerId") VALUES ($1)
       ON CONFLICT ("customerId") DO NOTHING
       RETURNING id`,
      [customerId],
    );
    if (inserted) return inserted.id;
    const existing = await this.db.one<{ id: string }>(
      `SELECT id FROM customer_carts WHERE "customerId"=$1`,
      [customerId],
    );
    if (!existing) throw new Error('Unable to access customer cart');
    return existing.id;
  }

  @Requires('order.create')
  @Get()
  async list(@Me() me: Principal) {
    const cartId = await this.ensureCart(me.userId);
    return ok({
      items: await this.db.q(
        `SELECT ci."listingId",ci.quantity,${demoMedicineName} AS name,m."requiresRx",
                p.name AS pharmacy, p."verificationStatus",
                l."pricePaise"::text, l."mrpPaise"::text,
                COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved")
                            FROM inventory_batches b
                           WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date),0)::int AS available,
                (l.active AND p."verificationStatus"='VERIFIED' AND
                  COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved")
                              FROM inventory_batches b
                             WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date),0)
                  >= ci.quantity) AS "availableForSale"
           FROM customer_cart_items ci
           JOIN pharmacy_listings l ON l.id=ci."listingId"
           JOIN medicines m ON m.id=l."medicineId"
           LEFT JOIN demo_record_registry demo_catalogue
             ON demo_catalogue.dataset='medeasy-demo-v1'
            AND demo_catalogue."entityType"='medicines'
            AND demo_catalogue."entityId"=m.id
           JOIN pharmacies p ON p.id=l."pharmacyId"
          WHERE ci."cartId"=$1
          ORDER BY ci."createdAt"`,
        [cartId],
      ),
      rxSalesEnabled: this.env.RX_MEDICINE_SALES_ENABLED === 'true',
    });
  }

  @Requires('order.create')
  @Put('items')
  async setItem(@Me() me: Principal, @Body() b: unknown) {
    const input = parse(cartItemSchema, b);
    const cartId = await this.ensureCart(me.userId);
    await this.addToCart(cartId, input);
    return ok({ saved: true });
  }

  /** Moves a guest cart into the account. The saved cart wins on conflicts; nothing is removed. */
  @Requires('order.create')
  @Post('merge')
  @HttpCode(200)
  async merge(@Me() me: Principal, @Body() b: unknown) {
    const { items } = parse(guestCartSchema, b);
    const cartId = await this.ensureCart(me.userId);
    const skipped: { listingId: string; reason: string }[] = [];
    let merged = 0;
    for (const item of items) {
      try {
        await this.addToCart(cartId, item, true);
        merged++;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        skipped.push({ listingId: item.listingId, reason: error.code });
      }
    }
    return ok({ merged, skipped });
  }

  private async addToCart(
    cartId: string,
    input: z.infer<typeof cartItemSchema>,
    keepLarger = false,
  ) {
    await this.db.tx(async (c) => {
      await c.query(`SELECT id FROM customer_carts WHERE id=$1 FOR UPDATE`, [cartId]);
      const listing = (
        await c.query<{
          id: string;
          pharmacyId: string;
          active: boolean;
          verificationStatus: string;
          available: number;
        }>(
          `SELECT l.id,l."pharmacyId",l.active,p."verificationStatus",
                  COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved")
                              FROM inventory_batches b
                             WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate">current_date),0)::int AS available
             FROM pharmacy_listings l
             JOIN pharmacies p ON p.id=l."pharmacyId"
            WHERE l.id=$1`,
          [input.listingId],
        )
      ).rows[0];
      if (!listing || !listing.active || listing.verificationStatus !== 'VERIFIED')
        throw notFound('Medicine listing is not available');
      const otherPharmacy = (
        await c.query(
          `SELECT 1
             FROM customer_cart_items ci
             JOIN pharmacy_listings l ON l.id=ci."listingId"
            WHERE ci."cartId"=$1 AND l."pharmacyId"<>$2
            LIMIT 1`,
          [cartId, listing.pharmacyId],
        )
      ).rows[0];
      if (otherPharmacy)
        throw badRequest('SINGLE_PHARMACY_ONLY', 'All cart items must be from one pharmacy');
      if (listing.available < input.quantity)
        throw new AppError(409, 'INSUFFICIENT_STOCK', 'The requested quantity is not available');
      await c.query(
        `INSERT INTO customer_cart_items ("cartId","listingId",quantity)
         VALUES ($1,$2,$3)
         ON CONFLICT ("cartId","listingId")
         DO UPDATE SET quantity=CASE WHEN $4::boolean
                          THEN GREATEST(customer_cart_items.quantity, EXCLUDED.quantity)
                          ELSE EXCLUDED.quantity END, "updatedAt"=now()`,
        [cartId, input.listingId, input.quantity, keepLarger],
      );
      await c.query(`UPDATE customer_carts SET "updatedAt"=now() WHERE id=$1`, [cartId]);
    });
  }

  @Requires('order.create')
  @Delete('items/:listingId')
  async removeItem(@Me() me: Principal, @Param('listingId', ParseUUIDPipe) listingId: string) {
    const cartId = await this.ensureCart(me.userId);
    await this.db.q(`DELETE FROM customer_cart_items WHERE "cartId"=$1 AND "listingId"=$2`, [
      cartId,
      listingId,
    ]);
    await this.db.q(`UPDATE customer_carts SET "updatedAt"=now() WHERE id=$1`, [cartId]);
    return ok({ removed: true });
  }

  @Requires('order.create')
  @Delete()
  async clear(@Me() me: Principal) {
    const cartId = await this.ensureCart(me.userId);
    await this.db.q(`DELETE FROM customer_cart_items WHERE "cartId"=$1`, [cartId]);
    await this.db.q(`UPDATE customer_carts SET "updatedAt"=now() WHERE id=$1`, [cartId]);
    return ok({ cleared: true });
  }
}

@Controller('orders')
export class OrdersController {
  constructor(
    private svc: OrdersService,
    private pay: PaymentsService,
  ) {}
  @Requires('order.create')
  @Post('checkout')
  @HttpCode(200)
  async checkout(@Me() me: Principal, @Headers('idempotency-key') key: string, @Body() b: unknown) {
    return ok(await this.svc.checkout(me.userId, key ?? '', parse(checkoutSchema, b)));
  }
  @Requires('order.create')
  @Get('delivery-fee')
  async deliveryFee() {
    return ok(this.svc.checkoutPaymentOptions());
  }
  @Requires('order.read.own') @Get() async list(@Me() me: Principal) {
    return ok(await this.svc.listForCustomer(me.userId));
  }
  @Requires('order.read.own') @Get(':id') async get(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return ok(await this.svc.getForCustomer(me, id));
  }
  @Requires('order.cancel.own')
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.cancelByCustomer(me, id);
    return ok({ cancelled: true });
  }
  @Requires('order.cancel.own')
  @Post(':id/fulfilments/:fulfilmentId/cancel')
  @HttpCode(200)
  async cancelFulfilment(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fulfilmentId', ParseUUIDPipe) fulfilmentId: string,
    @Body() b?: unknown,
  ) {
    const parsed = b ? parse(z.object({ reason: z.string().max(240).optional() }), b) : {};
    return ok(
      await this.svc.cancelFulfilmentByCustomer(me, id, fulfilmentId, parsed.reason),
    );
  }
  @Requires('order.cancel.own')
  @Post(':id/items/:itemId/cancel')
  @HttpCode(200)
  async cancelItem(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() b?: unknown,
  ) {
    const parsed = b ? parse(z.object({ reason: z.string().max(240).optional() }), b) : {};
    return ok(await this.svc.cancelItemByCustomer(me, id, itemId, parsed.reason));
  }
  @Requires('order.create')
  @Post(':id/pay')
  @HttpCode(200)
  async pay_(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.pay.createForOrder(me, id));
  }
  @Requires('order.read.own')
  @Get(':id/payment-qr')
  async paymentQr(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const png = await this.pay.generateOrderQr(me, id);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(png);
  }
  @Requires('order.create')
  @Post(':id/payment-proof')
  @HttpCode(200)
  async uploadPaymentProof(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const { contentBase64 } = parse(
      z.object({ contentBase64: z.string().min(4).max(8_000_000) }),
      b,
    );
    return ok(await this.pay.uploadProof(me, id, Buffer.from(contentBase64, 'base64')));
  }
  @Get(':id/payment-proof/document')
  async paymentProofDocument(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const doc = await this.pay.readProofDocument(me, id);
    res.setHeader('Content-Type', doc.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'attachment');
    res.end(doc.data);
  }
  @Requires('order.create')
  @Post(':id/demo-payment')
  @HttpCode(200)
  async simulateDemoPayment(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.pay.simulateDemoPayment(me, id));
  }
}

@Controller('payments')
export class PaymentsController {
  constructor(private svc: PaymentsService) {}
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-signature') sig?: string) {
    if (!req.rawBody) throw badRequest('VALIDATION_ERROR', 'Empty body');
    return ok(await this.svc.handleWebhook(req.rawBody, sig));
  }
  @Requires('order.refund.request')
  @Post('refunds')
  @HttpCode(200)
  async request(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z.object({
        orderId: uuid,
        reason: z.string().min(3).max(300),
        refundType: z.enum(['FULL', 'FULFILMENT', 'ITEM']).optional(),
        fulfilmentId: uuid.optional(),
        orderItemId: uuid.optional(),
        idempotencyKey: z.string().min(4).max(120).optional(),
      }),
      b,
    );
    return ok(
      await this.svc.requestRefund(me, x.orderId, x.reason, {
        refundType: x.refundType,
        fulfilmentId: x.fulfilmentId,
        orderItemId: x.orderItemId,
        idempotencyKey: x.idempotencyKey,
      }),
    );
  }
  @Requires('refund.approve')
  @Post('refunds/:id/approve')
  @HttpCode(200)
  async approve(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.approveRefund(me, id);
    return ok({ approved: true });
  }
}

@Controller('pharmacy')
export class PharmacyController {
  constructor(
    private db: Db,
    private orders: OrdersService,
    private wa: WhatsappService,
    private pay: PaymentsService,
  ) {}
  @Requires('order.read.pharmacy')
  @Get('payment-proofs')
  async paymentProofs(@Me() me: Principal) {
    return ok(await this.pay.listProofsForPharmacy(me));
  }
  @Requires('order.read.pharmacy')
  @Post('payment-proofs/:proofId/review')
  @HttpCode(200)
  async reviewPaymentProof(
    @Me() me: Principal,
    @Param('proofId', ParseUUIDPipe) proofId: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({
        decision: z.enum(['APPROVED', 'REJECTED']),
        notes: z.string().max(400).optional(),
      }),
      b,
    );
    return ok(await this.pay.reviewProof(me, proofId, x.decision, x.notes));
  }
  @Requires('order.read.pharmacy') @Get('dashboard') async dashboard(@Me() me: Principal) {
    const startOfToday = `date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`;
    const stats = await this.db.one(
      `SELECT
         count(*) FILTER (WHERE o."createdAt" >= ${startOfToday})::int AS "ordersToday",
         count(*) FILTER (WHERE f.status='AWAITING_PHARMACY')::int AS "pendingAcceptance",
         count(*) FILTER (WHERE f.status IN ('ACCEPTED','PREPARING'))::int AS "accepted",
         count(*) FILTER (WHERE f.status='READY_FOR_DISPATCH')::int AS "readyForDispatch",
         count(*) FILTER (WHERE f.status='DELIVERED' AND d."deliveredAt" >= ${startOfToday})::int AS "completedToday",
         COALESCE(sum(f."medicineSubtotalPaise") FILTER (WHERE f.status='DELIVERED' AND d."deliveredAt" >= ${startOfToday}),0)::text AS "salesTodayPaise",
         (SELECT count(DISTINCT p.id)::int
            FROM prescriptions p
            JOIN orders ord ON ord."prescriptionId"=p.id
            JOIN fulfilment_orders fo ON fo."orderId"=ord.id
           WHERE fo."pharmacyId"=ANY($1::uuid[])
             AND p.status IN ('PENDING_REVIEW','CLARIFICATION_REQUESTED')) AS "pendingPrescriptionReviews"
       FROM fulfilment_orders f
       JOIN orders o ON o.id=f."orderId"
       LEFT JOIN deliveries d ON d."fulfilmentId"=f.id
       WHERE f."pharmacyId" = ANY($1::uuid[]) AND f.status <> 'REASSIGNED'`,
      [me.pharmacyIds],
    );
    const weekSales = await this.db.q(
      `WITH days AS (
         SELECT generate_series(
           (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '6 days')::date,
           date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata')::date,
           interval '1 day'
         )::date AS day
       )
       SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
              COALESCE(sum(f."medicineSubtotalPaise"),0)::text AS "salesPaise"
         FROM days
         LEFT JOIN deliveries d
           ON (d."deliveredAt" AT TIME ZONE 'Asia/Kolkata')::date=days.day
          AND d.status='DELIVERED'
         LEFT JOIN fulfilment_orders f
           ON f.id=d."fulfilmentId" AND f."pharmacyId"=ANY($1::uuid[]) AND f.status <> 'REASSIGNED'
        GROUP BY days.day
        ORDER BY days.day`,
      [me.pharmacyIds],
    );
    const stockAlerts = await this.db.q(
      `SELECT b.id, ${demoMedicineName} AS name, b."batchNumber", b."expiryDate", b.recalled,
              (b."quantityOnHand"-b."quantityReserved")::int AS available,
              (b."quantityOnHand"-b."quantityReserved" <= 5) AS "lowStock"
         FROM inventory_batches b
         JOIN pharmacy_listings l ON l.id=b."listingId"
         JOIN medicines m ON m.id=l."medicineId"
         LEFT JOIN demo_record_registry demo_catalogue
           ON demo_catalogue.dataset='medeasy-demo-v1'
          AND demo_catalogue."entityType"='medicines'
          AND demo_catalogue."entityId"=m.id
        WHERE b."pharmacyId" = ANY($1::uuid[])
          AND (b.recalled OR b."quantityOnHand"-b."quantityReserved" <= 5
               OR b."expiryDate" <= current_date + 90)
        ORDER BY b.recalled DESC, b."expiryDate"
        LIMIT 20`,
      [me.pharmacyIds],
    );
    const incomingOrders = await this.db.q(
      `SELECT o.id, f.id AS "fulfilmentId", f.status, o."paymentStatus",
              f."medicineSubtotalPaise"::text AS "totalPaise",
              f."medicineSubtotalPaise"::text,
              f."allocatedDeliveryFeePaise"::text,
              CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                   THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
              o."rxRequired", o."createdAt", d."partnerId" AS "deliveryPartnerId",
              partner."fullName" AS "deliveryPartnerName"
         FROM fulfilment_orders f
         JOIN orders o ON o.id=f."orderId"
         LEFT JOIN deliveries d ON d."fulfilmentId"=f.id
         LEFT JOIN users partner ON partner.id=d."partnerId"
        WHERE f."pharmacyId" = ANY($1::uuid[])
          AND f.status IN ('AWAITING_PHARMACY','ACCEPTED','PREPARING','READY_FOR_DISPATCH')
        ORDER BY o."createdAt" DESC
        LIMIT 10`,
      [me.pharmacyIds],
    );
    return ok({ stats, weekSales, stockAlerts, incomingOrders });
  }
  @Requires('order.read.pharmacy') @Get('orders') async list(@Me() me: Principal) {
    return ok(await this.orders.listForPharmacy(me));
  }
  @Requires('order.prepare')
  @Get('delivery-partners')
  async deliveryPartners() {
    return ok(
      await this.db.q(
        `SELECT u.id,u."fullName"
           FROM users u
           JOIN user_role_assignments a ON a."userId"=u.id
           JOIN roles r ON r.id=a."roleId"
          WHERE r.name='DELIVERY_PARTNER' AND u.status='ACTIVE'
          ORDER BY u."fullName"`,
      ),
    );
  }
  @Requires('order.read.pharmacy')
  @Get('profile')
  async profile(@Me() me: Principal) {
    return ok(
      await this.db.q(
        `SELECT id,name,city,pincode,"servicePincodes","verificationStatus"
           FROM pharmacies
          WHERE id=ANY($1::uuid[])
          ORDER BY name`,
        [me.pharmacyIds],
      ),
    );
  }
  @Requires('listing.manage')
  @Put('profile')
  async updateProfile(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z
        .object({
          pharmacyId: uuid,
          name: z.string().trim().min(2).max(160),
          city: z.string().trim().min(2).max(80),
          pincode: z.string().regex(/^\d{6}$/),
          servicePincodes: z
            .array(z.string().regex(/^\d{6}$/))
            .min(1)
            .max(100),
        })
        .refine((value) => new Set(value.servicePincodes).size === value.servicePincodes.length, {
          message: 'Service PIN codes must be unique',
        }),
      b,
    );
    const result = await this.db.tx(async (c) => {
      const updated = (
        await c.query<{ id: string }>(
          `UPDATE pharmacies
              SET name=$2,city=$3,pincode=$4,"servicePincodes"=$5
            WHERE id=$1 AND id=ANY($6::uuid[])
          RETURNING id`,
          [x.pharmacyId, x.name, x.city, x.pincode, x.servicePincodes, me.pharmacyIds],
        )
      ).rows[0];
      if (!updated) throw notFound('Pharmacy not found');
      await audit(c, {
        actorId: me.userId,
        action: 'pharmacy.profile_update',
        entityType: 'pharmacy',
        entityId: updated.id,
        pharmacyId: updated.id,
      });
      return updated;
    });
    return ok(result);
  }
  @Requires('pharmacy.manage.staff')
  @Get('staff')
  async staff(@Me() me: Principal, @Query('pharmacyId') pharmacyId?: string) {
    const id = pharmacyId ? parse(uuid, pharmacyId) : me.pharmacyIds[0];
    if (!id || !me.pharmacyIds.includes(id)) throw notFound('Pharmacy not found');
    return ok(
      await this.db.q(
        `SELECT m.id,m."userId",u."fullName",u.email,m."roleName",m.active
           FROM pharmacy_memberships m
           JOIN users u ON u.id=m."userId"
          WHERE m."pharmacyId"=$1
          ORDER BY m.active DESC,u."fullName"`,
        [id],
      ),
    );
  }
  @Requires('pharmacy.manage.staff')
  @Post('staff')
  @HttpCode(200)
  async addStaff(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z.object({
        pharmacyId: uuid,
        email: z
          .string()
          .email()
          .max(254)
          .transform((value) => value.toLowerCase()),
        roleName: z.enum(['PHARMACY_MANAGER', 'PHARMACIST', 'INVENTORY_STAFF']),
      }),
      b,
    );
    if (!me.pharmacyIds.includes(x.pharmacyId)) throw notFound('Pharmacy not found');
    const membership = await this.db.tx(async (c) => {
      const user = (
        await c.query<{ id: string }>(
          `SELECT id FROM users WHERE lower(email)=lower($1) AND status='ACTIVE'`,
          [x.email],
        )
      ).rows[0];
      if (!user) throw notFound('An active Med Easy account is required before adding staff');
      await c.query(
        `INSERT INTO user_role_assignments ("userId","roleId")
         SELECT $1,id FROM roles WHERE name=$2
         ON CONFLICT ("userId","roleId") DO NOTHING`,
        [user.id, x.roleName],
      );
      const row = (
        await c.query<{ id: string }>(
          `INSERT INTO pharmacy_memberships ("userId","pharmacyId","roleName",active)
           VALUES ($1,$2,$3,true)
           ON CONFLICT ("userId","pharmacyId")
           DO UPDATE SET "roleName"=EXCLUDED."roleName",active=true
           RETURNING id`,
          [user.id, x.pharmacyId, x.roleName],
        )
      ).rows[0];
      await audit(c, {
        actorId: me.userId,
        action: 'pharmacy.staff_add',
        entityType: 'pharmacy_membership',
        entityId: row.id,
        pharmacyId: x.pharmacyId,
        meta: { roleName: x.roleName },
      });
      return row;
    });
    return ok(membership);
  }
  @Requires('pharmacy.manage.staff')
  @Post('staff/:id/deactivate')
  @HttpCode(200)
  async deactivateStaff(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const result = await this.db.tx(async (c) => {
      const membership = (
        await c.query<{ pharmacyId: string; userId: string }>(
          `SELECT "pharmacyId","userId" FROM pharmacy_memberships
            WHERE id=$1 AND "pharmacyId"=ANY($2::uuid[]) FOR UPDATE`,
          [id, me.pharmacyIds],
        )
      ).rows[0];
      if (!membership || membership.userId === me.userId) throw notFound('Staff member not found');
      await c.query(`UPDATE pharmacy_memberships SET active=false WHERE id=$1`, [id]);
      await audit(c, {
        actorId: me.userId,
        action: 'pharmacy.staff_deactivate',
        entityType: 'pharmacy_membership',
        entityId: id,
        pharmacyId: membership.pharmacyId,
      });
      return { deactivated: true };
    });
    return ok(result);
  }
  @Requires('order.accept')
  @Post('orders/:id/accept')
  @HttpCode(200)
  async accept(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('fulfilmentId') fulfilmentId?: string,
  ) {
    const fid = fulfilmentId ? parse(uuid, fulfilmentId) : undefined;
    const res = await this.orders.pharmacyDecision(me, id, 'ACCEPT', undefined, fid);
    return ok({ accepted: true, ...res });
  }
  @Requires('order.reject')
  @Post('orders/:id/reject')
  @HttpCode(200)
  async reject(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('fulfilmentId') fulfilmentId?: string,
    @Body() b?: unknown,
  ) {
    const fid = fulfilmentId ? parse(uuid, fulfilmentId) : undefined;
    const parsed = b ? parse(z.object({ reason: z.string().max(240).optional() }), b) : {};
    const res = await this.orders.pharmacyDecision(
      me,
      id,
      'REJECT',
      undefined,
      fid,
      parsed.reason,
    );
    return ok({ rejected: true, ...res });
  }
  @Requires('order.prepare')
  @Post('orders/:id/:step')
  @HttpCode(200)
  async step(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('step') step: string,
    @Query('fulfilmentId') fulfilmentId?: string,
  ) {
    if (step !== 'preparing' && step !== 'ready') throw notFound();
    const fid = fulfilmentId ? parse(uuid, fulfilmentId) : undefined;
    await this.orders.pharmacyAdvance(
      me,
      id,
      step === 'preparing' ? 'PREPARING' : 'READY_FOR_DISPATCH',
      fid,
    );
    return ok({ ok: true });
  }
  // Inventory: pharmacy scope always comes from verified membership.
  @Requires('inventory.read')
  @Get('inventory')
  async inventory(@Me() me: Principal, @Query('q') query = '') {
    const term = query.slice(0, 80).replace(/[%_\\]/g, '');
    return ok(
      await this.db.q(
        `SELECT b.id,${demoMedicineName} AS name,b."batchNumber",b."expiryDate",
                b."quantityOnHand",b."quantityReserved",b.recalled,
                l."pricePaise"::text, l."mrpPaise"::text,
                (b."quantityOnHand"-b."quantityReserved")::int AS available
         FROM inventory_batches b
         JOIN pharmacy_listings l ON l.id=b."listingId"
         JOIN medicines m ON m.id=l."medicineId"
         LEFT JOIN demo_record_registry demo_catalogue
           ON demo_catalogue.dataset='medeasy-demo-v1'
          AND demo_catalogue."entityType"='medicines'
          AND demo_catalogue."entityId"=m.id
        WHERE b."pharmacyId" = ANY($1::uuid[])
          AND ($2 = '' OR ${demoMedicineName} ILIKE $3 OR m.name ILIKE $3 OR b."batchNumber" ILIKE $3)
        ORDER BY b."expiryDate" LIMIT 200`,
        [me.pharmacyIds, term, `%${term}%`],
      ),
    );
  }
  @Requires('inventory.read')
  @Get('inventory/listings')
  async inventoryListings(@Me() me: Principal) {
    return ok(
      await this.db.q(
        `SELECT l.id AS "listingId",p.name AS "pharmacyName",${demoMedicineName} AS name,
                l.active
           FROM pharmacy_listings l
           JOIN pharmacies p ON p.id=l."pharmacyId"
           JOIN medicines m ON m.id=l."medicineId"
           LEFT JOIN demo_record_registry demo_catalogue
             ON demo_catalogue.dataset='medeasy-demo-v1'
            AND demo_catalogue."entityType"='medicines'
            AND demo_catalogue."entityId"=m.id
          WHERE l."pharmacyId" = ANY($1::uuid[])
          ORDER BY p.name, name`,
        [me.pharmacyIds],
      ),
    );
  }
  @Requires('inventory.adjust')
  @Post('inventory/batches')
  @HttpCode(200)
  async addBatch(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z.object({
        listingId: uuid,
        batchNumber: z.string().min(1).max(40),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        quantity: z.number().int().min(1).max(100000),
      }),
      b,
    );
    const r = await this.db.tx(async (c) => {
      const l = (
        await c.query<{ pharmacyId: string }>(
          `SELECT "pharmacyId" FROM pharmacy_listings WHERE id=$1 AND "pharmacyId" = ANY($2::uuid[])`,
          [x.listingId, me.pharmacyIds],
        )
      ).rows[0];
      if (!l) throw notFound('Listing not found');
      const batch = (
        await c.query<{ id: string }>(
          `INSERT INTO inventory_batches ("pharmacyId","listingId","batchNumber","expiryDate","quantityOnHand") VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [l.pharmacyId, x.listingId, x.batchNumber, x.expiryDate, x.quantity],
        )
      ).rows[0];
      await c.query(
        `INSERT INTO stock_movements ("batchId",type,quantity,"actorId") VALUES ($1,'RECEIPT',$2,$3)`,
        [batch.id, x.quantity, me.userId],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'inventory.receive',
        entityType: 'batch',
        entityId: batch.id,
        pharmacyId: l.pharmacyId,
      });
      return batch;
    });
    return ok(r);
  }
  @Requires('inventory.adjust')
  @Put('inventory/batches/:id')
  async updateBatch(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({
        batchNumber: z.string().trim().min(1).max(40),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
      b,
    );
    await this.db.tx(async (c) => {
      const current = (
        await c.query<{ id: string; pharmacyId: string; recalled: boolean }>(
          `SELECT id,"pharmacyId",recalled FROM inventory_batches
            WHERE id=$1 AND "pharmacyId"=ANY($2::uuid[]) FOR UPDATE`,
          [id, me.pharmacyIds],
        )
      ).rows[0];
      if (!current) throw notFound('Batch not found');
      if (current.recalled)
        throw new AppError(409, 'BATCH_RECALLED', 'Recalled batches cannot be edited');
      await c.query(`UPDATE inventory_batches SET "batchNumber"=$2, "expiryDate"=$3 WHERE id=$1`, [
        id,
        x.batchNumber,
        x.expiryDate,
      ]);
      await audit(c, {
        actorId: me.userId,
        action: 'inventory.batch_update',
        entityType: 'batch',
        entityId: id,
        pharmacyId: current.pharmacyId,
      });
    });
    return ok({ updated: true });
  }
  @Requires('inventory.adjust')
  @Post('inventory/batches/:id/adjust')
  @HttpCode(200)
  async adjustBatch(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    const x = parse(
      z.object({
        delta: z
          .number()
          .int()
          .min(-100000)
          .max(100000)
          .refine((value) => value !== 0),
        reason: z.string().trim().min(3).max(200),
      }),
      b,
    );
    await this.db.tx(async (c) => {
      const batch = (
        await c.query<{
          pharmacyId: string;
          quantityOnHand: number;
          quantityReserved: number;
          recalled: boolean;
        }>(
          `SELECT "pharmacyId","quantityOnHand","quantityReserved",recalled FROM inventory_batches
            WHERE id=$1 AND "pharmacyId"=ANY($2::uuid[]) FOR UPDATE`,
          [id, me.pharmacyIds],
        )
      ).rows[0];
      if (!batch) throw notFound('Batch not found');
      if (batch.recalled)
        throw new AppError(409, 'BATCH_RECALLED', 'Recalled stock cannot be adjusted');
      const quantityOnHand = batch.quantityOnHand + x.delta;
      if (quantityOnHand < batch.quantityReserved)
        throw badRequest(
          'INVALID_STOCK_ADJUSTMENT',
          'Adjustment cannot reduce stock below the quantity already reserved',
        );
      await c.query(`UPDATE inventory_batches SET "quantityOnHand"=$2 WHERE id=$1`, [
        id,
        quantityOnHand,
      ]);
      await c.query(
        `INSERT INTO stock_movements ("batchId",type,quantity,reason,"actorId")
         VALUES ($1,'ADJUSTMENT',$2,$3,$4)`,
        [id, x.delta, x.reason, me.userId],
      );
      await audit(c, {
        actorId: me.userId,
        action: 'inventory.stock_adjustment',
        entityType: 'batch',
        entityId: id,
        pharmacyId: batch.pharmacyId,
        meta: { delta: x.delta, reason: x.reason },
      });
    });
    return ok({ adjusted: true });
  }
  @Requires('inventory.adjust')
  @Post('inventory/batches/:id/recall')
  @HttpCode(200)
  async recall(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.tx(async (c) => {
      const r = await c.query<{ id: string; pharmacyId: string }>(
        `UPDATE inventory_batches SET recalled=true
          WHERE id=$1 AND "pharmacyId" = ANY($2::uuid[])
          RETURNING id, "pharmacyId"`,
        [id, me.pharmacyIds],
      );
      if (!r.rows[0]) throw notFound('Batch not found');
      await audit(c, {
        actorId: me.userId,
        action: 'inventory.batch_recall',
        entityType: 'batch',
        entityId: id,
        pharmacyId: r.rows[0].pharmacyId,
      });
    });
    return ok({ recalled: true });
  }
  @Requires('order.read.pharmacy')
  @Get('audit')
  async pharmacyAudit(@Me() me: Principal) {
    return ok(
      await this.db.q(
        `SELECT a.id, a.action, a."entityType", a."entityId", a."createdAt",
                u."fullName" AS "actorName", a.meta
           FROM audit_events a
           LEFT JOIN users u ON u.id=a."actorId"
          WHERE a."pharmacyId" = ANY($1::uuid[])
          ORDER BY a."createdAt" DESC
          LIMIT 100`,
        [me.pharmacyIds],
      ),
    );
  }
  @Requires('listing.manage')
  @Get('listings')
  async listings(@Me() me: Principal) {
    const pharmacies = await this.db.q(
      `SELECT id,name,"verificationStatus" FROM pharmacies WHERE id = ANY($1::uuid[]) ORDER BY name`,
      [me.pharmacyIds],
    );
    const listings = await this.db.q(
      `SELECT l.id AS "listingId",l."pharmacyId",p.name AS "pharmacyName",
              l."medicineId",m.id,${demoMedicineName} AS name,
              ${demoMedicineGenericName} AS "genericName",m."requiresRx",
              l."pricePaise"::text, l."mrpPaise"::text, l.active,
              COALESCE((SELECT sum(b."quantityOnHand"-b."quantityReserved")
                FROM inventory_batches b
                WHERE b."listingId"=l.id AND NOT b.recalled AND b."expiryDate" > current_date),0)::int AS available
         FROM pharmacy_listings l
         JOIN pharmacies p ON p.id=l."pharmacyId"
         JOIN medicines m ON m.id=l."medicineId"
         LEFT JOIN demo_record_registry demo_catalogue
           ON demo_catalogue.dataset='medeasy-demo-v1'
          AND demo_catalogue."entityType"='medicines'
          AND demo_catalogue."entityId"=m.id
        WHERE l."pharmacyId" = ANY($1::uuid[])
        ORDER BY p.name, name`,
      [me.pharmacyIds],
    );
    return ok({ pharmacies, listings });
  }
  @Requires('listing.manage')
  @Get('listings/catalogue')
  async listingCatalogue(@Query() q: unknown) {
    const { q: term } = parse(z.object({ q: z.string().max(80).default('') }), q);
    return ok(
      await this.db.q(
        `SELECT m.id,${demoMedicineName} AS name,
                ${demoMedicineGenericName} AS "genericName",m."requiresRx"
           FROM medicines m
           LEFT JOIN demo_record_registry demo_catalogue
             ON demo_catalogue.dataset='medeasy-demo-v1'
            AND demo_catalogue."entityType"='medicines'
            AND demo_catalogue."entityId"=m.id
          WHERE m.active AND (
            $1 = '%%' OR m.name ILIKE $1 OR m."genericName" ILIKE $1
            OR demo_catalogue."fixtureKey"=ANY($2::text[])
          )
          ORDER BY (demo_catalogue."entityId" IS NULL), m.name LIMIT 50`,
        [`%${term.replace(/[%_\\]/g, '')}%`, demoKeysMatching(term)],
      ),
    );
  }
  @Requires('listing.manage')
  @Post('listings')
  @HttpCode(200)
  async saveListing(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z.object({
        pharmacyId: uuid,
        medicineId: uuid,
        pricePaise: z.string().regex(/^\d{1,12}$/),
        mrpPaise: z.string().regex(/^\d{1,12}$/),
        active: z.boolean(),
      }),
      b,
    );
    if (BigInt(x.pricePaise) > BigInt(x.mrpPaise))
      throw badRequest('VALIDATION_ERROR', 'MRP must be greater than or equal to price');
    const result = await this.db.tx(async (client) => {
      const pharmacy = (
        await client.query<{ id: string; verificationStatus: string }>(
          `SELECT id,"verificationStatus" FROM pharmacies
            WHERE id=$1 AND id=ANY($2::uuid[]) FOR UPDATE`,
          [x.pharmacyId, me.pharmacyIds],
        )
      ).rows[0];
      if (!pharmacy) throw notFound('Pharmacy not found');
      if (x.active && pharmacy.verificationStatus !== 'VERIFIED')
        throw new AppError(
          409,
          'PHARMACY_NOT_VERIFIED',
          'Listings cannot be activated until the pharmacy is verified',
        );
      const medicine = (
        await client.query<{ id: string }>(`SELECT id FROM medicines WHERE id=$1 AND active`, [
          x.medicineId,
        ])
      ).rows[0];
      if (!medicine) throw notFound('Medicine not found');
      const listing = (
        await client.query<{ id: string; active: boolean }>(
          `INSERT INTO pharmacy_listings ("pharmacyId","medicineId","pricePaise","mrpPaise",active)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT ("pharmacyId","medicineId") DO UPDATE
             SET "pricePaise"=EXCLUDED."pricePaise",
                 "mrpPaise"=EXCLUDED."mrpPaise",
                 active=EXCLUDED.active
           RETURNING id,active`,
          [x.pharmacyId, x.medicineId, x.pricePaise, x.mrpPaise, x.active],
        )
      ).rows[0];
      await audit(client, {
        actorId: me.userId,
        action: 'listing.save',
        entityType: 'pharmacy_listing',
        entityId: listing.id,
        pharmacyId: pharmacy.id,
        meta: { pricePaise: x.pricePaise, mrpPaise: x.mrpPaise, active: listing.active },
      });
      return listing;
    });
    return ok(result);
  }
  @Requires('whatsapp.manage')
  @Get('whatsapp')
  async whatsapp(@Me() me: Principal) {
    const pharmacies = await this.db.q(
      `SELECT id,name,"whatsappEnabled","ownerPhone"
         FROM pharmacies
        WHERE id=ANY($1::uuid[])
        ORDER BY name`,
      [me.pharmacyIds],
    );
    return ok({ ...this.wa.status(), pharmacies });
  }
  @Requires('whatsapp.manage')
  @Put('whatsapp/settings')
  async updateWhatsappSettings(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(
      z
        .object({
          pharmacyId: uuid,
          enabled: z.boolean(),
          ownerPhone: z
            .string()
            .regex(/^\+[1-9]\d{7,14}$/)
            .nullable(),
        })
        .refine((value) => !value.enabled || value.ownerPhone !== null, {
          message: 'A business phone number is required to enable notifications',
        }),
      b,
    );
    const pharmacy = await this.db.tx(async (c) => {
      const updated = (
        await c.query<{ id: string; name: string }>(
          `UPDATE pharmacies
              SET "ownerPhone"=$2, "whatsappEnabled"=$3
            WHERE id=$1 AND id=ANY($4::uuid[])
          RETURNING id,name`,
          [x.pharmacyId, x.ownerPhone, x.enabled, me.pharmacyIds],
        )
      ).rows[0];
      if (!updated) throw notFound('Pharmacy not found');
      await audit(c, {
        actorId: me.userId,
        action: 'pharmacy.whatsapp_settings',
        entityType: 'pharmacy',
        entityId: updated.id,
        pharmacyId: updated.id,
        meta: { enabled: x.enabled, phoneConfigured: x.ownerPhone !== null },
      });
      return updated;
    });
    return ok({ pharmacyId: pharmacy.id, updated: true });
  }
}

@Controller('whatsapp')
export class WhatsappController {
  constructor(private svc: WhatsappService) {}
  @Requires('order.accept') @Get('actions/:token') async peek(
    @Me() me: Principal,
    @Param('token') t: string,
  ) {
    return ok(await this.svc.peek(me, t));
  }
  @Requires('order.accept')
  @Post('actions/:token')
  @HttpCode(200)
  async act(@Me() me: Principal, @Param('token') t: string, @Body() b: unknown) {
    const { decision } = parse(z.object({ decision: z.enum(['ACCEPT', 'REJECT']) }), b);
    return ok(await this.svc.redeem(me, t, decision));
  }
}

@Controller('prescriptions')
export class PrescriptionsController {
  constructor(private svc: PrescriptionsService) {}
  /** JSON body { contentBase64 }. The server ignores any client-declared MIME type. */
  @Requires('prescription.upload')
  @Post()
  @HttpCode(200)
  async upload(@Me() me: Principal, @Body() b: unknown) {
    const { contentBase64 } = parse(
      z.object({ contentBase64: z.string().min(4).max(8_000_000) }),
      b,
    );
    return ok(await this.svc.upload(me, Buffer.from(contentBase64, 'base64')));
  }
  @Requires('prescription.read.own') @Get('mine') async mine(@Me() me: Principal) {
    return ok(await this.svc.listOwn(me.userId));
  }
  @Requires('prescription.review') @Get('queue') async queue(@Me() me: Principal) {
    return ok(await this.svc.queue(me));
  }
  @Requires('prescription.review') @Get('reviewer') async reviewer(@Me() me: Principal) {
    return ok(await this.svc.reviewer(me));
  }
  @Requires('prescription.review')
  @Get(':id/reviews')
  async reviews(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.svc.reviewHistory(me, id));
  }
  @Get(':id/document')
  async doc(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const d = await this.svc.readDocument(me, id);
    res.setHeader('Content-Type', d.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'attachment');
    res.end(d.data);
  }
  @Requires('prescription.review')
  @Get(':id/demo-extraction')
  async demoExtraction(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.svc.extractDemoText(me, id));
  }
  @Requires('prescription.review')
  @Post(':id/review')
  @HttpCode(200)
  async review(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() b: unknown) {
    const x = parse(
      z.object({
        decision: z.enum(['APPROVED', 'REJECTED', 'CLARIFICATION_REQUESTED']),
        notes: z.string().max(500).optional(),
      }),
      b,
    );
    await this.svc.review(me, id, x.decision, x.notes);
    return ok({ reviewed: true });
  }
}

@Controller('refills')
export class RefillsController {
  constructor(private svc: RefillsService) {}
  @Requires('refill.manage.own') @Get() async list(@Me() me: Principal) {
    return ok(await this.svc.list(me));
  }
  @Requires('refill.manage.own') @Post() @HttpCode(200) async create(
    @Me() me: Principal,
    @Body() b: unknown,
  ) {
    return ok(await this.svc.create(me, parse(createPlanSchema, b)));
  }
  @Requires('refill.manage.own') @Put('items/:id/adjust') async adjust(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: unknown,
  ) {
    await this.svc.adjust(me, id, parse(adjustSchema, b).adjustmentDays);
    return ok({ ok: true });
  }
  @Requires('refill.manage.own') @Post('items/:id/skip') @HttpCode(200) async skip(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.svc.skip(me, id);
    return ok({ ok: true });
  }
  @Requires('refill.manage.own') @Post('items/:id/refill-now') @HttpCode(200) async now(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return ok(await this.svc.refillNow(me, id));
  }
  @Requires('refill.manage.own')
  @Post('plans/:id/:action')
  @HttpCode(200)
  async plan(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') a: string,
  ) {
    const m: Record<string, 'ACTIVE' | 'PAUSED' | 'CANCELLED'> = {
      resume: 'ACTIVE',
      pause: 'PAUSED',
      cancel: 'CANCELLED',
    };
    if (!m[a]) throw notFound();
    await this.svc.setPlanStatus(me, id, m[a]);
    return ok({ ok: true });
  }
}

@Controller('delivery')
export class DeliveryController {
  constructor(
    private db: Db,
    private orders: OrdersService,
  ) {}
  @Requires('delivery.read.assigned')
  @Get('assigned')
  async assigned(@Me() me: Principal) {
    // Deliberately no prescription or item-level health data: partners see address, status, allocated fee, and COD collection info only.
    return ok(
      await this.db.q(
        `SELECT o.id AS "orderId", f.id AS "fulfilmentId", f.status, o."paymentStatus",
                o."totalPaise"::text, f."allocatedDeliveryFeePaise"::text,
                f."deliverySubsidyPaise"::text,
                CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                     THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
                a.line1, a.city, a.pincode
           FROM deliveries d
           JOIN fulfilment_orders f ON f.id=d."fulfilmentId"
           JOIN orders o ON o.id=f."orderId"
           JOIN order_addresses a ON a."orderId"=o.id
          WHERE d."partnerId"=$1
            AND d.status <> 'DELIVERED'
            AND f.status IN ('READY_FOR_DISPATCH','OUT_FOR_DELIVERY')`,
        [me.userId],
      ),
    );
  }
  @Requires('order.prepare')
  @Post('assign/:orderId')
  @HttpCode(200)
  async assign(
    @Me() me: Principal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() b: unknown,
  ) {
    const { partnerId, fulfilmentId } = parse(
      z.object({ partnerId: uuid, fulfilmentId: uuid.optional() }),
      b,
    );
    // Scoped to caller's pharmacy & fulfilment READY_FOR_DISPATCH (supports reassigning rider pre-delivery without duplicate rows).
    const r = await this.db.q(
      `UPDATE deliveries d SET "partnerId"=$3, "assignedAt"=now()
         FROM fulfilment_orders f
        WHERE d."fulfilmentId"=f.id
          AND f."orderId"=$1
          AND f."pharmacyId" = ANY($2::uuid[])
          AND ($4::uuid IS NULL OR f.id=$4)
          AND f.status='READY_FOR_DISPATCH'
          AND d.status <> 'DELIVERED'
          AND EXISTS (SELECT 1 FROM user_role_assignments a JOIN roles r ON r.id=a."roleId" JOIN users u ON u.id=a."userId" WHERE a."userId"=$3 AND r.name='DELIVERY_PARTNER' AND u.status='ACTIVE')
      RETURNING d.id, f.id AS "fulfilmentId"`,
      [orderId, me.pharmacyIds, partnerId, fulfilmentId ?? null],
    );
    if (!r[0]) throw notFound('Delivery not found');
    return ok({ assigned: true, fulfilmentId: r[0].fulfilmentId });
  }
  @Requires('delivery.update')
  @Post(':id/:step')
  @HttpCode(200)
  async step(
    @Me() me: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('step') s: string,
    @Body() b: unknown,
  ) {
    if (s === 'fail') {
      const { reason, fulfilmentId } = parse(
        z.object({
          reason: z.string().trim().min(3).max(300),
          fulfilmentId: uuid.optional(),
        }),
        b,
      );
      return ok(await this.orders.reportFailedDelivery(me, id, reason, fulfilmentId));
    }
    if (s !== 'pickup' && s !== 'deliver') throw notFound();
    const { proofNote, codCollected, fulfilmentId } = parse(
      z.object({
        proofNote: z.string().trim().min(3).max(300).optional(),
        codCollected: z.boolean().optional(),
        fulfilmentId: uuid.optional(),
      }),
      b,
    );
    if (s === 'deliver' && !proofNote)
      throw badRequest('DELIVERY_PROOF_REQUIRED', 'A delivery proof note is required');
    await this.orders.deliveryUpdate(
      me,
      id,
      s === 'pickup' ? 'OUT_FOR_DELIVERY' : 'DELIVERED',
      proofNote,
      codCollected,
      fulfilmentId,
    );
    return ok({ ok: true });
  }
}

@Controller('admin')
export class AdminController {
  constructor(
    private db: Db,
    private refills: RefillsService,
  ) {}
  @Requires('audit.view')
  @Get('overview')
  async overview() {
    return ok(
      await this.db.one(
        `SELECT
           (SELECT count(*)::int FROM user_role_assignments a JOIN roles r ON r.id=a."roleId" JOIN users u ON u.id=a."userId" WHERE r.name='CUSTOMER' AND u.status='ACTIVE') AS "registeredCustomers",
           (SELECT count(*)::int FROM pharmacies WHERE "verificationStatus"='VERIFIED') AS "verifiedPharmacies",
           (SELECT count(*)::int FROM pharmacies WHERE "verificationStatus"='PENDING') AS "pendingPharmacies",
           (SELECT count(*)::int FROM orders WHERE status IN ('AWAITING_PRESCRIPTION_REVIEW','AWAITING_PHARMACY','ACCEPTED','PREPARING','READY_FOR_DISPATCH','OUT_FOR_DELIVERY')) AS "activeOrders",
           (SELECT count(*)::int FROM prescriptions WHERE status IN ('PENDING_REVIEW','CLARIFICATION_REQUESTED')) AS "pendingPrescriptionReviews",
           (SELECT count(*)::int FROM prescription_reviews
             WHERE "createdAt" >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS "rxReviewsToday",
           (SELECT count(*)::int FROM inventory_batches
             WHERE "quantityOnHand"-"quantityReserved" <= 5 AND "expiryDate">current_date AND NOT recalled) AS "lowStockBatches",
           (SELECT count(*)::int FROM inventory_batches
             WHERE "expiryDate"<=current_date AND "quantityOnHand"-"quantityReserved">0) AS "expiredBatches",
           (SELECT count(*)::int FROM deliveries WHERE status IN ('ASSIGNED','PICKED_UP')) AS "activeDeliveries",
           (SELECT count(*)::int FROM deliveries d
             JOIN fulfilment_orders f ON f.id=d."fulfilmentId"
             JOIN orders o ON o.id=f."orderId"
             WHERE d."partnerId" IS NULL AND o.status='READY_FOR_DISPATCH') AS "unassignedDeliveries"`,
      ),
    );
  }
  @Requires('admin.orders.view')
  @Get('orders')
  async orders() {
    return ok(
      await this.db.q(
        `SELECT o.id,o.status,o."paymentStatus",o."totalPaise"::text,
                CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p."orderId"=o.id AND p.provider='cod')
                     THEN 'COD' ELSE 'UPI' END AS "paymentMethod",
                o."rxRequired",o."createdAt",p.name AS "pharmacyName",
                rx.status AS "prescriptionStatus",
                CASE WHEN rx.status IN ('REJECTED','CLARIFICATION_REQUESTED')
                     THEN review.notes ELSE NULL END AS "prescriptionReviewReason",
                d.status AS "deliveryStatus", (d."partnerId" IS NOT NULL) AS "deliveryAssigned"
           FROM orders o
           JOIN fulfilment_orders f ON f."orderId"=o.id
           JOIN pharmacies p ON p.id=f."pharmacyId"
           LEFT JOIN prescriptions rx ON rx.id=o."prescriptionId"
           LEFT JOIN LATERAL (
             SELECT pr.notes FROM prescription_reviews pr
              WHERE pr."prescriptionId"=rx.id
              ORDER BY pr."createdAt" DESC,pr.id DESC LIMIT 1
           ) review ON true
           LEFT JOIN deliveries d ON d."fulfilmentId"=f.id
          ORDER BY o."createdAt" DESC
          LIMIT 100`,
      ),
    );
  }
  @Requires('pharmacy.approve') @Get('pharmacies/pending') async pending() {
    return ok(
      await this.db.q(
        `SELECT p.id,p.name,p.city,p."verificationStatus",
                lic."licenseNumber", COALESCE(lic.verified,false) AS "licenseVerified"
           FROM pharmacies p
           LEFT JOIN LATERAL (
             SELECT "licenseNumber",verified FROM pharmacy_licenses
              WHERE "pharmacyId"=p.id ORDER BY id LIMIT 1
           ) lic ON true
          WHERE p."verificationStatus"='PENDING'
          ORDER BY p."createdAt"`,
      ),
    );
  }
  @Requires('pharmacy.approve')
  @Post('pharmacies/:id/verify')
  @HttpCode(200)
  async verify(@Me() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() b: unknown) {
    const { decision } = parse(
      z.object({ decision: z.enum(['VERIFIED', 'REJECTED', 'SUSPENDED']) }),
      b,
    );
    const lic =
      decision !== 'VERIFIED' ||
      !!(await this.db.one(`SELECT 1 FROM pharmacy_licenses WHERE "pharmacyId"=$1 AND verified`, [
        id,
      ]));
    if (!lic)
      throw new AppError(
        409,
        'LICENCE_UNVERIFIED',
        'A verified licence record is required before approval',
      );
    const r = await this.db.q(
      `UPDATE pharmacies SET "verificationStatus"=$2, "verifiedAt"=now(), "verifiedById"=$3 WHERE id=$1 RETURNING id`,
      [id, decision, me.userId],
    );
    if (!r[0]) throw notFound('Pharmacy not found');
    await audit(this.db, {
      actorId: me.userId,
      action: `pharmacy.${decision.toLowerCase()}`,
      entityType: 'pharmacy',
      entityId: id,
    });
    return ok({ ok: true });
  }
  @Requires('audit.view') @Get('audit') async audit(@Query('page') p = '1') {
    return ok(
      await this.db.q(
        `SELECT id,"actorId",action,"entityType","entityId","createdAt" FROM audit_events ORDER BY "createdAt" DESC LIMIT 50 OFFSET $1`,
        [(Math.max(1, Number(p) || 1) - 1) * 50],
      ),
    );
  }
  @Requires('security.view') @Get('security-events') async sec(@Me() me: Principal) {
    return ok(
      await this.db.q(
        `SELECT type,"userId",CASE WHEN $1 THEN NULL ELSE ip END AS ip,"createdAt"
           FROM security_events ORDER BY "createdAt" DESC LIMIT 100`,
        [me.readOnlyDemo === true],
      ),
    );
  }
  @Requires('security.view')
  @Get('db-security-status')
  async dbSecurityStatus() {
    return ok(
      await this.db.one(
        `SELECT current_user AS "currentUser", session_user AS "sessionUser",
                r.rolsuper AS "isSuperuser", r.rolbypassrls AS "bypassRls",
                r.rolcreatedb AS "canCreateDb", r.rolcreaterole AS "canCreateRole",
                current_setting('app.is_admin', true) AS "rlsIsAdmin",
                current_setting('app.bypass_rls', true) AS "rlsBypass"
           FROM pg_roles r WHERE r.rolname = current_user`,
      ),
    );
  }
  /** Manual trigger of the idempotent reminder tick (the scheduler calls the same method). */
  @Requires('audit.view') @Post('jobs/refill-reminders') @HttpCode(200) async tick() {
    return ok(await this.refills.runDueReminders());
  }
}
