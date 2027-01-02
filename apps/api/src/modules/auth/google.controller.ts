import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Me, Principal, Public, Requires, SESSION_COOKIE } from '../../common/auth';
import { notFound } from '../../common/errors';
import { parse } from '../../common/validation';
import { Env } from '../../config/env';
import { GoogleAuthService, safeNext } from './google.service';

const STATE_COOKIE = 'me_oauth';

@Controller('auth')
export class GoogleAuthController {
  constructor(
    private google: GoogleAuthService,
    private env: Env,
  ) {}

  private options(maxAge: number, path: string) {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: this.env.NODE_ENV === 'production' || this.env.NODE_ENV === 'staging',
      path,
      maxAge,
    };
  }
  private stateCookie(res: Response, value: string) {
    res.cookie(STATE_COOKIE, value, this.options(10 * 60_000, '/api/v1/auth/google'));
  }

  @Public()
  @Get('providers')
  providers() {
    return { data: { google: this.google.enabled } };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('google/start')
  start(@Query('next') next: string, @Query('consent') consent: string, @Res() res: Response) {
    if (!this.google.enabled) throw notFound('Google sign-in is not configured');
    const r = this.google.begin({ next: safeNext(next), consent: consent === '1' });
    this.stateCookie(res, r.cookie);
    res.redirect(r.url);
  }

  /** Linking is a signed-in, CSRF-checked action. */
  @Requires('order.create')
  @Post('google/link')
  @HttpCode(200)
  link(@Me() me: Principal, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    parse(z.object({}).strict(), b ?? {});
    if (!this.google.enabled) throw notFound('Google sign-in is not configured');
    const r = this.google.begin({ next: '/account', consent: false, linkUserId: me.userId });
    this.stateCookie(res, r.cookie);
    return { data: { url: r.url } };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('google/callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const app = this.env.APPLICATION_URL.replace(/\/+$/, '');
    const saved = this.google.open((req.cookies as Record<string, string>)?.[STATE_COOKIE]);
    res.clearCookie(STATE_COOKIE, { path: '/api/v1/auth/google' });
    if (!this.google.enabled || !saved || !code || state !== saved.state)
      return res.redirect(`${app}/login?oauth=failed`);
    let outcome;
    try {
      const claims = await this.google.exchange(String(code), saved);
      outcome = await this.google.complete(claims, saved, req.ip, req.header('user-agent'));
    } catch {
      return res.redirect(`${app}/login?oauth=failed`);
    }
    if ('session' in outcome) {
      res.cookie(
        SESSION_COOKIE,
        outcome.session,
        this.options(this.env.SESSION_TTL_HOURS * 3600_000, '/'),
      );
      return res.redirect(`${app}${saved.next}`);
    }
    if ('linked' in outcome) return res.redirect(`${app}/account`);
    const page = outcome.refused === 'consent' ? 'register' : 'login';
    return res.redirect(`${app}/${page}?oauth=${outcome.refused}`);
  }
}
