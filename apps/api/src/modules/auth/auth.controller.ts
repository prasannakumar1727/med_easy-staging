import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { Me, Principal, Public, SESSION_COOKIE } from '../../common/auth';
import { parse } from '../../common/validation';
import { z } from 'zod';
import { AuthService, loginSchema, registerSchema } from './auth.service';
import { Env } from '../../config/env';
import { Db } from '../../database/db';

@Controller('auth')
export class AuthController {
  constructor(
    private svc: AuthService,
    private env: Env,
    private db: Db,
  ) {}
  private setCookie(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.NODE_ENV === 'production' || this.env.NODE_ENV === 'staging',
      path: '/',
      maxAge: this.env.SESSION_TTL_HOURS * 3600_000,
    });
  }
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  async register(@Body() b: unknown) {
    return { data: await this.svc.register(parse(registerSchema, b)) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() b: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.login(parse(loginSchema, b), req.ip, req.header('user-agent'));
    this.setCookie(res, r.token);
    return { data: { userId: r.userId, roles: r.roles, csrfToken: r.csrf } };
  }
  @Post('logout') @HttpCode(200) async logout(
    @Me() me: Principal,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.svc.logout(me.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { data: { ok: true } };
  }
  @Get('me') async me(@Me() me: Principal) {
    return {
      data: {
        userId: me.userId,
        roles: me.roles,
        csrfToken: me.csrf,
        pharmacyCount: me.pharmacyIds.length,
        readOnly: me.readOnlyDemo === true,
      },
    };
  }
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(@Body() b: unknown) {
    const { email } = parse(z.object({ email: z.string().email().max(200) }), b);
    return { data: await this.svc.requestPasswordReset(email) };
  }
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Body() b: unknown) {
    const x = parse(
      z.object({
        token: z.string().min(20).max(200),
        newPassword: z.string().min(10).max(128),
      }),
      b,
    );
    return { data: await this.svc.resetPassword(x.token, x.newPassword) };
  }
  /** Development-only. Returns 404 unless NODE_ENV=development AND DEV_LOGIN_ENABLED=true. */
  @Public()
  @Post('dev-login')
  @HttpCode(200)
  async dev(@Body() b: { email?: string }, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.devLogin(String(b?.email ?? ''));
    this.setCookie(res, r.token);
    return { data: { userId: r.userId, csrfToken: r.csrf, notice: 'DEVELOPMENT LOGIN' } };
  }
}
