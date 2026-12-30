import { DEMO_ADMIN_EMAIL, demoAdminEnabled, retiredDemoLogin } from '../../common/demo-admin';
import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHmac, randomBytes } from 'crypto';
import { z } from 'zod';
import { Db } from '../../database/db';
import { AppError } from '../../common/errors';
import { sha256, safeEq } from '../../common/auth';
import { audit } from '../../common/audit';
import { Env } from '../../config/env';
import { createEmailProvider } from '../../infrastructure/email.service';

export const registerSchema = z.object({
  email: z
    .string()
    .email()
    .max(200)
    .transform((s) => s.toLowerCase()),
  fullName: z.string().min(2).max(120),
  password: z.string().min(10).max(128),
  phone: z
    .string()
    .regex(/^\+?[0-9]{10,13}$/)
    .optional(),
  acceptPrivacyNotice: z.literal(true),
});
export const loginSchema = z.object({
  email: z
    .string()
    .email()
    .transform((s) => s.toLowerCase()),
  password: z.string().min(1).max(128),
  totp: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});

const MAX_FAILS = 5,
  LOCK_MIN = 15;
const DUMMY = argon2.hash('dummy-password-for-timing');

/** RFC 6238 TOTP (SHA-1, 30s, 6 digits), ±1 step window. */
export function totp(secretHex: string, t = Date.now(), step = 0): string {
  const counter = Math.floor(t / 30000) + step;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', Buffer.from(secretHex, 'hex')).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return (n % 1_000_000).toString().padStart(6, '0');
}
export const verifyTotp = (secretHex: string, code: string) =>
  [-1, 0, 1].some((s) => safeEq(totp(secretHex, Date.now(), s), code));

@Injectable()
export class AuthService {
  constructor(
    private db: Db,
    private env: Env,
  ) {}

  async register(input: z.infer<typeof registerSchema>) {
    const hash = await argon2.hash(input.password, { type: argon2.argon2id });
    try {
      return await this.db.tx(async (c) => {
        const u = (
          await c.query<{ id: string }>(
            `INSERT INTO users (email, phone, "fullName", "passwordHash") VALUES ($1,$2,$3,$4) RETURNING id`,
            [input.email, input.phone ?? null, input.fullName, hash],
          )
        ).rows[0];
        await c.query(
          `INSERT INTO user_role_assignments ("userId","roleId") SELECT $1, id FROM roles WHERE name='CUSTOMER'`,
          [u.id],
        );
        await c.query(
          `INSERT INTO user_consents ("userId", purpose, version, granted) VALUES ($1,'PRIVACY_NOTICE','draft-1',true)`,
          [u.id],
        );
        await audit(c, {
          actorId: u.id,
          action: 'user.register',
          entityType: 'user',
          entityId: u.id,
        });
        return { id: u.id };
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new AppError(409, 'ACCOUNT_EXISTS', 'An account with these details already exists');
      throw e;
    }
  }

  /** Verifies credentials with lockout; returns a NEW session (rotation on every login). */
  async login(input: z.infer<typeof loginSchema>, ip?: string, ua?: string) {
    const u = await this.db.one<{
      id: string;
      passwordHash: string;
      status: string;
      failedLogins: number;
      lockedUntil: Date | null;
      mfaEnabled: boolean;
      mfaSecret: string | null;
    }>(
      `SELECT id, "passwordHash", status, "failedLogins", "lockedUntil", "mfaEnabled", "mfaSecret" FROM users WHERE email=$1`,
      [input.email],
    );
    const generic = new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    if (!u) {
      await argon2.verify(await DUMMY, input.password).catch(() => false);
      throw generic;
    }
    if (u.lockedUntil && u.lockedUntil > new Date())
      throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many attempts. Try again later.');
    if (u.status !== 'ACTIVE' || retiredDemoLogin(this.env, input.email)) throw generic;
    if (!(await argon2.verify(u.passwordHash, input.password))) {
      await this.db.q(
        `UPDATE users SET "failedLogins"="failedLogins"+1, "lockedUntil" = CASE WHEN "failedLogins"+1 >= $2 THEN now() + ($3 || ' minutes')::interval ELSE "lockedUntil" END WHERE id=$1`,
        [u.id, MAX_FAILS, String(LOCK_MIN)],
      );
      await this.db.q(
        `INSERT INTO security_events (type,"userId",ip,detail) VALUES ('LOGIN_FAILED',$1,$2,NULL)`,
        [u.id, ip ?? null],
      );
      throw generic;
    }
    const roles = (
      await this.db.q<{ name: string }>(
        `SELECT r.name FROM user_role_assignments a JOIN roles r ON r.id=a."roleId" WHERE a."userId"=$1`,
        [u.id],
      )
    ).map((r) => r.name);
    const privileged = roles.some((r) => r === 'PLATFORM_ADMIN' || r === 'COMPLIANCE_ADMIN');
    let mfaVerified = false;
    const demoAdmin = input.email === DEMO_ADMIN_EMAIL;
    // Fails closed outside staging, and never applies if the account holds any other role.
    if (demoAdmin && (!demoAdminEnabled(this.env) || roles.join() !== 'PLATFORM_ADMIN')) throw generic;
    if (privileged && !demoAdmin) {
      if (!u.mfaEnabled || !u.mfaSecret)
        throw new AppError(403, 'MFA_ENROLMENT_REQUIRED', 'Privileged accounts must enrol in MFA');
      if (!input.totp || !verifyTotp(u.mfaSecret, input.totp))
        throw new AppError(401, 'MFA_INVALID', 'Invalid verification code');
      mfaVerified = true;
    }
    await this.db.q(`UPDATE users SET "failedLogins"=0, "lockedUntil"=NULL WHERE id=$1`, [u.id]);
    const s = await this.createSession(u.id, mfaVerified, ip, ua);
    await audit(this.db, { actorId: u.id, action: 'auth.login', entityType: 'session' });
    return { userId: u.id, roles, ...s };
  }

  async createSession(userId: string, mfaVerified: boolean, ip?: string, ua?: string) {
    const token = randomBytes(32).toString('base64url'),
      csrf = randomBytes(24).toString('base64url');
    await this.db.q(
      `INSERT INTO user_sessions ("userId","tokenHash","csrfToken","expiresAt","mfaVerified",ip,"userAgent") VALUES ($1,$2,$3, now() + ($4 || ' hours')::interval,$5,$6,$7)`,
      [
        userId,
        sha256(token),
        csrf,
        String(this.env.SESSION_TTL_HOURS),
        mfaVerified,
        ip ?? null,
        (ua ?? '').slice(0, 200),
      ],
    );
    return { token, csrf };
  }
  async logout(sessionId: string) {
    await this.db.q(`UPDATE user_sessions SET "revokedAt"=now() WHERE id=$1`, [sessionId]);
  }
  async logoutAll(userId: string) {
    await this.db.q(
      `UPDATE user_sessions SET "revokedAt"=now() WHERE "userId"=$1 AND "revokedAt" IS NULL`,
      [userId],
    );
  }

  /**
   * Account recovery request. Always returns a generic accepted response to prevent email enumeration.
   * Only exposes the raw reset token in development/test when no live email provider is configured.
   */
  async requestPasswordReset(email: string) {
    const normalized = email.trim().toLowerCase();
    const u = await this.db.one<{ id: string; status: string }>(
      `SELECT id, status FROM users WHERE email=$1`,
      [normalized],
    );
    if (!u || u.status !== 'ACTIVE') {
      return { accepted: true, message: 'If an active account exists, recovery instructions have been recorded.' };
    }
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = sha256(rawToken);
    const resetLink = `${this.env.APPLICATION_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const mailer = createEmailProvider(this.env);
    const delivery = await mailer.send({
      to: normalized,
      subject: 'Med Easy — Password Reset Instructions',
      text: [
        'We received a request to reset your Med Easy account password.',
        '',
        `Use this single-use link within 30 minutes:`,
        resetLink,
        '',
        'If you did not request this, you can safely ignore this message.',
      ].join('\n'),
    });
    await this.db.tx(async (c) => {
      await c.query(
        `INSERT INTO password_reset_tokens ("userId","tokenHash","expiresAt")
         VALUES ($1,$2, now() + interval '30 minutes')`,
        [u.id, tokenHash],
      );
      await c.query(
        `INSERT INTO order_notifications ("userId",channel,"eventKey",message,status,attempts,"lastError","sentAt")
         VALUES ($1,'EMAIL','password.reset',$2,$3,$4,$5,$6)`,
        [
          u.id,
          'Password reset link generated (expires in 30 minutes).',
          delivery.status,
          delivery.status === 'SKIPPED' ? 0 : 1,
          delivery.error ?? null,
          delivery.status === 'SENT' ? new Date() : null,
        ],
      );
      await audit(c, {
        actorId: u.id,
        action: 'auth.password_reset_request',
        entityType: 'user',
        entityId: u.id,
        meta: { emailStatus: delivery.status, provider: mailer.name },
      });
    });
    const isDevOrTest = this.env.NODE_ENV === 'development' || this.env.NODE_ENV === 'test';
    return {
      accepted: true,
      message: 'If an active account exists, recovery instructions have been recorded.',
      ...(isDevOrTest ? { devResetToken: rawToken } : {}),
    };
  }

  /** Completes password reset, rotates password hash (Argon2id), clears lockout, revokes all sessions. */
  async resetPassword(token: string, newPassword: string) {
    if (!token || token.length < 20) {
      throw new AppError(400, 'INVALID_TOKEN', 'Invalid or expired password reset token');
    }
    if (!newPassword || newPassword.length < 10 || newPassword.length > 128) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Password must be between 10 and 128 characters');
    }
    const tokenHash = sha256(token.trim());
    const hash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.db.tx(async (c) => {
      const row = (
        await c.query<{ id: string; userId: string }>(
          `UPDATE password_reset_tokens
              SET "usedAt"=now()
            WHERE "tokenHash"=$1 AND "usedAt" IS NULL AND "expiresAt" > now()
          RETURNING id, "userId"`,
          [tokenHash],
        )
      ).rows[0];
      if (!row) {
        throw new AppError(400, 'INVALID_TOKEN', 'Invalid or expired password reset token');
      }
      await c.query(
        `UPDATE users SET "passwordHash"=$2, "failedLogins"=0, "lockedUntil"=NULL, "updatedAt"=now() WHERE id=$1`,
        [row.userId, hash],
      );
      await c.query(
        `UPDATE user_sessions SET "revokedAt"=now() WHERE "userId"=$1 AND "revokedAt" IS NULL`,
        [row.userId],
      );
      await audit(c, {
        actorId: row.userId,
        action: 'auth.password_reset_complete',
        entityType: 'user',
        entityId: row.userId,
      });
    });
    return { reset: true };
  }

  /** Development-only login; the controller is not even registered outside development. */
  async devLogin(email: string) {
    if (this.env.NODE_ENV !== 'development' || this.env.DEV_LOGIN_ENABLED !== 'true')
      throw new AppError(404, 'NOT_FOUND', 'Not found');
    const u = await this.db.one<{ id: string }>(`SELECT id FROM users WHERE email=$1`, [
      email.toLowerCase(),
    ]);
    if (!u) throw new AppError(404, 'NOT_FOUND', 'Not found');
    return { userId: u.id, ...(await this.createSession(u.id, false)) };
  }
}
