import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Db } from '../../database/db';
import { AppError } from '../../common/errors';
import { sha256 } from '../../common/auth';
import { audit } from '../../common/audit';
import { Env } from '../../config/env';
import { OrdersService } from '../orders/orders.service';
import type { Principal } from '../../common/auth';

export interface WhatsappProvider {
  readonly name: 'none' | 'mock' | 'cloud_api';
  readonly simulated: boolean;
  send(
    toPhone: string,
    templateKey: string,
    bodyText: string,
  ): Promise<{ status: 'SENT' | 'SIMULATED' | 'NOT_CONFIGURED'; providerMessageId?: string }>;
}
/** No credentials: nothing is sent and the UI shows "Not configured". */
export const noneProvider: WhatsappProvider = {
  name: 'none',
  simulated: false,
  send: async () => ({ status: 'NOT_CONFIGURED' }),
};
/** Local development only. Never sends anything; records a visibly SIMULATED event. */
export const mockProvider: WhatsappProvider = {
  name: 'mock',
  simulated: true,
  send: async () => ({
    status: 'SIMULATED',
    providerMessageId: `sim_${randomBytes(6).toString('hex')}`,
  }),
};

const TOKEN_TTL_MIN = 30;

@Injectable()
export class WhatsappService {
  readonly provider: WhatsappProvider;
  constructor(
    private db: Db,
    private env: Env,
    private orders: OrdersService,
  ) {
    // cloud_api is rejected at config load until a real adapter exists, so only none|mock reach here.
    this.provider = env.WHATSAPP_PROVIDER === 'mock' ? mockProvider : noneProvider;
  }
  status() {
    return {
      provider: this.provider.name,
      configured: this.provider.name !== 'none',
      simulated: this.provider.simulated,
      note:
        this.provider.name === 'none'
          ? 'Not configured: new-order alerts appear on the dashboard only.'
          : this.provider.simulated
            ? 'SIMULATED: no real WhatsApp messages are sent.'
            : '',
    };
  }

  async send(phone: string, templateKey: string, text: string) {
    const r = await this.provider.send(phone, templateKey, text);
    await this.db.q(
      `INSERT INTO whatsapp_message_events (provider, simulated, "templateKey", "toHash", status, "providerMessageId") VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        this.provider.name,
        this.provider.simulated,
        templateKey,
        createHash('sha256').update(phone).digest('hex'),
        r.status,
        r.providerMessageId ?? null,
      ],
    );
    return r;
  }

  /** New-order alert: minimal text + single-use expiring link. No items, names or prescription data. */
  async notifyNewOrder(orderId: string) {
    const isDemo = await this.db.one(
      `SELECT 1 FROM demo_record_registry
        WHERE dataset='medeasy-demo-v1' AND "entityType"='orders' AND "entityId"=$1`,
      [orderId],
    );
    if (isDemo) return;
    const f = await this.db.withTenantContext({ bypassRls: true }, async (c) =>
      (
        await c.query<{
          fid: string;
          pharmacyId: string;
          ownerPhone: string | null;
          whatsappEnabled: boolean;
        }>(
          `SELECT f.id AS fid, f."pharmacyId", p."ownerPhone", p."whatsappEnabled" FROM fulfilment_orders f JOIN pharmacies p ON p.id=f."pharmacyId" WHERE f."orderId"=$1`,
          [orderId],
        )
      ).rows[0] ?? null,
    );
    if (!f) return;
    if (!f.ownerPhone || !f.whatsappEnabled) return;
    const token = randomBytes(32).toString('base64url');
    await this.db.q(
      `INSERT INTO action_tokens ("tokenHash","fulfilmentId","pharmacyId",action,"expiresAt") VALUES ($1,$2,$3,'ORDER_REVIEW', now() + ($4 || ' minutes')::interval)`,
      [sha256(token), f.fid, f.pharmacyId, String(TOKEN_TTL_MIN)],
    );
    const link = `${this.env.APPLICATION_URL}/pharmacy/action/${token}`;
    const r = await this.send(
      f.ownerPhone,
      'new_order_v1',
      `Med Easy: you have a new order to review. Sign in and open: ${link} (expires in ${TOKEN_TTL_MIN} min)`,
    );
    await audit(this.db, {
      action: 'whatsapp.new_order_alert',
      entityType: 'fulfilment',
      entityId: f.fid,
      pharmacyId: f.pharmacyId,
      meta: { status: r.status },
    });
  }

  /** Describes what a token points at; reveals nothing unless the signed-in user belongs to that pharmacy. */
  async peek(me: Principal, token: string) {
    const t = await this.db.one<{
      orderId: string;
      pharmacyId: string;
      expiresAt: Date;
      usedAt: Date | null;
    }>(
      `SELECT f."orderId", t."pharmacyId", t."expiresAt", t."usedAt" FROM action_tokens t JOIN fulfilment_orders f ON f.id=t."fulfilmentId" WHERE t."tokenHash"=$1`,
      [sha256(token)],
    );
    if (!t || t.usedAt || t.expiresAt < new Date() || !me.pharmacyIds.includes(t.pharmacyId))
      throw new AppError(
        410,
        'ACTION_LINK_INVALID',
        'This link is invalid, expired or already used',
      );
    return { orderId: t.orderId };
  }

  /**
   * Accept/reject through a link. The token is only a pointer: the backend still requires an
   * authenticated pharmacy user, re-checks authority, and burns the token atomically with the decision.
   */
  async redeem(me: Principal, token: string, decision: 'ACCEPT' | 'REJECT') {
    return this.db.tx(async (c) => {
      const t = (
        await c.query<{ id: string; orderId: string; pharmacyId: string }>(
          `UPDATE action_tokens t SET "usedAt"=now() FROM fulfilment_orders f
          WHERE t."tokenHash"=$1 AND t."usedAt" IS NULL AND t."expiresAt" > now() AND f.id=t."fulfilmentId"
          RETURNING t.id, f."orderId", t."pharmacyId"`,
          [sha256(token)],
        )
      ).rows[0];
      if (!t)
        throw new AppError(
          410,
          'ACTION_LINK_INVALID',
          'This link is invalid, expired or already used',
        );
      if (!me.pharmacyIds.includes(t.pharmacyId))
        throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do that'); // rolls back: token not burned
      await this.orders.pharmacyDecision(me, t.orderId, decision, c);
      return { orderId: t.orderId, decision };
    });
  }
}
