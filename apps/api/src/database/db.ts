import { AsyncLocalStorage } from 'async_hooks';
import { Pool, PoolClient, QueryResultRow } from 'pg';

export type Tx = PoolClient;

export interface TenantContext {
  userId?: string;
  pharmacyIds?: string[];
  isAdmin?: boolean;
  bypassRls?: boolean;
}

/**
 * Per-request AsyncLocalStorage holding the verified principal's PostgreSQL RLS context.
 * Applied strictly transaction-locally (`set_config(..., true)`) so pooled connections NEVER
 * retain one user's identity after COMMIT or ROLLBACK.
 */
export const tenantAls = new AsyncLocalStorage<TenantContext>();

export async function applyTenantGucs(c: PoolClient, ctx: TenantContext): Promise<void> {
  await c.query(
    `SELECT set_config('app.user_id', $1, true),
            set_config('app.pharmacy_ids', $2, true),
            set_config('app.is_admin', $3, true),
            set_config('app.bypass_rls', $4, true)`,
    [
      ctx.userId ?? '',
      (ctx.pharmacyIds ?? []).join(','),
      ctx.isAdmin ? 'true' : 'false',
      ctx.bypassRls ? 'true' : 'false',
    ],
  );
}

export class Db {
  constructor(public readonly pool: Pool) {}

  async q<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const ctx = tenantAls.getStore();
    if (!ctx) {
      return (await this.pool.query<T>(text, params)).rows;
    }
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await applyTenantGucs(c, ctx);
      const res = await c.query<T>(text, params);
      await c.query('COMMIT');
      return res.rows;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  async one<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<T | null> {
    return (await this.q<T>(text, params))[0] ?? null;
  }

  /** Runs fn inside a transaction; binds current tenant RLS context transaction-locally if present. */
  async tx<T>(fn: (c: Tx) => Promise<T>): Promise<T> {
    const ctx = tenantAls.getStore();
    for (let attempt = 0; ; attempt++) {
      const c = await this.pool.connect();
      try {
        await c.query('BEGIN');
        if (ctx) await applyTenantGucs(c, ctx);
        const r = await fn(c);
        await c.query('COMMIT');
        return r;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => undefined);
        const code = (e as { code?: string }).code;
        if ((code === '40001' || code === '40P01') && attempt < 3) continue;
        throw e;
      } finally {
        c.release();
      }
    }
  }

  /**
   * Explicitly executes fn inside a transaction with caller-supplied RLS context
   * (also propagated to AsyncLocalStorage inside fn so nested Db calls stay aligned).
   */
  async withTenantContext<T>(ctx: TenantContext, fn: (c: Tx) => Promise<T>): Promise<T> {
    return tenantAls.run(ctx, () => this.tx(fn));
  }
}
