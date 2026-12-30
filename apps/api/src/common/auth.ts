import {
  CallHandler,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, timingSafeEqual } from 'crypto';
import { Observable } from 'rxjs';
import type { Request } from 'express';
import { hasPermission, Permission, RoleName } from '@med-easy/shared';
import { Db, tenantAls } from '../database/db';
import { AppError, forbidden } from './errors';
import {
  DEMO_ADMIN_EMAIL,
  demoAdminEnabled,
  demoAdminMayCall,
  retiredDemoLogin,
} from './demo-admin';
import { Env } from '../config/env';

export interface Principal {
  userId: string;
  sessionId: string;
  roles: RoleName[];
  csrf: string;
  mfaVerified: boolean;
  lastAuthAt: Date;
  /** Verified pharmacy memberships (never taken from the client). */
  pharmacyIds: string[];
  /** The staging-only demo admin: restricted to a fixed list of routes. */
  readOnlyDemo?: boolean;
}
export type AuthedRequest = Request & { principal?: Principal; id?: string };

export const SESSION_COOKIE = 'me_session';
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const Public = () => SetMetadata('public', true);
export const Requires = (...p: Permission[]) => SetMetadata('perms', p);
export const Me = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal =>
    ctx.switchToHttp().getRequest<AuthedRequest>().principal as Principal,
);

const PRIVILEGED: RoleName[] = ['PLATFORM_ADMIN', 'COMPLIANCE_ADMIN'];

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private db: Db,
    private reflector: Reflector,
    private env: Env,
  ) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const handler = ctx.getHandler(),
      cls = ctx.getClass();
    if (this.reflector.getAllAndOverride<boolean>('public', [handler, cls])) return true;
    const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    if (!token) throw new UnauthorizedException();
    const s = await this.db.one<{
      id: string;
      userId: string;
      csrfToken: string;
      mfaVerified: boolean;
      lastAuthAt: Date;
      status: string;
      email: string;
    }>(
      `SELECT s.id, s."userId", s."csrfToken", s."mfaVerified", s."lastAuthAt", u.status, u.email
         FROM user_sessions s JOIN users u ON u.id = s."userId"
        WHERE s."tokenHash" = $1 AND s."revokedAt" IS NULL AND s."expiresAt" > now()`,
      [sha256(token)],
    );
    if (!s || s.status !== 'ACTIVE' || retiredDemoLogin(this.env, s.email))
      throw new UnauthorizedException();
    const roles = (
      await this.db.q<{ name: RoleName }>(
        `SELECT r.name FROM user_role_assignments a JOIN roles r ON r.id = a."roleId" WHERE a."userId" = $1`,
        [s.userId],
      )
    ).map((r) => r.name);
    const pharmacyIds = (
      await this.db.q<{ pharmacyId: string }>(
        `SELECT m."pharmacyId" FROM pharmacy_memberships m JOIN pharmacies p ON p.id = m."pharmacyId"
        WHERE m."userId" = $1 AND m.active`,
        [s.userId],
      )
    ).map((r) => r.pharmacyId);
    const readOnlyDemo = s.email === DEMO_ADMIN_EMAIL;
    if (readOnlyDemo) {
      if (!demoAdminEnabled(this.env)) throw new UnauthorizedException();
      if (!demoAdminMayCall(req.method, req.path))
        throw new AppError(403, 'DEMO_READ_ONLY', 'The demo admin account is read-only');
    }
    // Privileged accounts must have completed MFA for this session.
    if (!readOnlyDemo && roles.some((r) => PRIVILEGED.includes(r)) && !s.mfaVerified)
      throw new AppError(403, 'MFA_REQUIRED', 'Multi-factor authentication required');
    // CSRF: state-changing requests must echo the session's CSRF token.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const h = req.header('x-csrf-token');
      if (!h || !safeEq(h, s.csrfToken))
        throw new AppError(403, 'CSRF_INVALID', 'Invalid CSRF token');
    }
    req.principal = {
      userId: s.userId,
      sessionId: s.id,
      roles,
      csrf: s.csrfToken,
      mfaVerified: s.mfaVerified,
      lastAuthAt: s.lastAuthAt,
      pharmacyIds,
      readOnlyDemo,
    };
    const need = this.reflector.getAllAndOverride<Permission[]>('perms', [handler, cls]);
    if (need && !need.every((p) => hasPermission(roles, p))) throw forbidden();
    return true;
  }
}

/**
 * Global interceptor that binds the authenticated principal's PostgreSQL RLS context into
 * AsyncLocalStorage for the lifetime of the request. Unauthenticated requests run with an empty
 * non-privileged context (bypassRls: false), so RLS-protected tables return 0 rows by default.
 */
@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const p = req.principal;
    const tenantCtx = p
      ? {
          userId: p.userId,
          pharmacyIds: p.pharmacyIds,
          isAdmin: p.roles.some((r) => PRIVILEGED.includes(r)),
          bypassRls: false,
        }
      : { userId: '', pharmacyIds: [], isAdmin: false, bypassRls: false };

    return new Observable((subscriber) => {
      tenantAls.run(tenantCtx, () => {
        next.handle().subscribe({
          next: (val) => subscriber.next(val),
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        });
      });
    });
  }
}
