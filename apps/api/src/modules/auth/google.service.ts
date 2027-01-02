import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, createHmac, createPublicKey, randomBytes, verify } from 'crypto';
import { audit } from '../../common/audit';
import { safeEq } from '../../common/auth';
import { Env } from '../../config/env';
import { Db } from '../../database/db';
import { AuthService } from './auth.service';

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

export interface OAuthState {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  consent: boolean;
  linkUserId?: string;
  expires: number;
}
export interface GoogleClaims {
  sub: string;
  email: string;
  name: string;
}
export type OAuthOutcome =
  | { session: string }
  | { linked: true }
  | { refused: 'password_first' | 'consent' | 'not_customer' | 'failed' };

/** Only same-site paths may be used as a return address. */
export const safeNext = (v: unknown) =>
  typeof v === 'string' && /^\/(?![/\\])[A-Za-z0-9/_\-?=&%.]*$/.test(v) ? v : '/';

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');

@Injectable()
export class GoogleAuthService {
  constructor(
    private db: Db,
    private env: Env,
    private auth: AuthService,
  ) {}

  get enabled() {
    return Boolean(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET);
  }
  get redirectUri() {
    return `${this.env.APPLICATION_URL.replace(/\/+$/, '')}/api/v1/auth/google/callback`;
  }

  private sign(body: string) {
    return createHmac('sha256', this.env.SESSION_SECRET).update(`oauth:${body}`).digest('base64url');
  }
  seal(s: OAuthState) {
    const body = b64(JSON.stringify(s));
    return `${body}.${this.sign(body)}`;
  }
  open(cookie: string | undefined): OAuthState | null {
    const [body, mac] = (cookie ?? '').split('.');
    if (!body || !mac || !safeEq(mac, this.sign(body))) return null;
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as OAuthState;
    return s.expires > Date.now() ? s : null;
  }

  begin(options: { next: string; consent: boolean; linkUserId?: string }) {
    const s: OAuthState = {
      state: randomBytes(24).toString('base64url'),
      nonce: randomBytes(24).toString('base64url'),
      verifier: randomBytes(48).toString('base64url'),
      expires: Date.now() + 10 * 60_000,
      ...options,
    };
    const url = `${AUTHORIZE}?${new URLSearchParams({
      client_id: this.env.GOOGLE_CLIENT_ID,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: s.state,
      nonce: s.nonce,
      code_challenge: createHash('sha256').update(s.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    })}`;
    return { url, cookie: this.seal(s) };
  }

  /** Exchanges the code and verifies the ID token's signature, issuer, audience, expiry and nonce. */
  async exchange(code: string, s: OAuthState): Promise<GoogleClaims> {
    const res = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.env.GOOGLE_CLIENT_ID,
        client_secret: this.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: s.verifier,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error('Google token exchange failed');
    const { id_token } = (await res.json()) as { id_token?: string };
    const keys = (await (await fetch(JWKS, { signal: AbortSignal.timeout(8000) })).json()) as {
      keys: (Record<string, string> & { kid: string })[];
    };
    return this.verifyIdToken(id_token ?? '', keys.keys, s.nonce);
  }

  verifyIdToken(
    token: string,
    keys: (Record<string, string> & { kid: string })[],
    nonce: string,
  ): GoogleClaims {
    const [h, p, sig] = token.split('.');
    if (!h || !p || !sig) throw new Error('Malformed ID token');
    const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as { alg: string; kid: string };
    const jwk = keys.find((k) => k.kid === header.kid);
    if (header.alg !== 'RS256' || !jwk) throw new Error('Unknown ID token key');
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(sig, 'base64url')))
      throw new Error('Bad ID token signature');
    const c = JSON.parse(Buffer.from(p, 'base64url').toString()) as Record<string, unknown>;
    if (
      !['https://accounts.google.com', 'accounts.google.com'].includes(String(c.iss)) ||
      c.aud !== this.env.GOOGLE_CLIENT_ID ||
      Number(c.exp) * 1000 <= Date.now() ||
      c.nonce !== nonce ||
      c.email_verified !== true ||
      typeof c.sub !== 'string' ||
      typeof c.email !== 'string'
    )
      throw new Error('ID token claims rejected');
    return { sub: c.sub, email: c.email.toLowerCase(), name: String(c.name ?? '').slice(0, 120) };
  }

  /** Google sign-in is for customer-only accounts, so it can never bypass staff or admin MFA. */
  private async isCustomerOnly(userId: string) {
    const roles = await this.db.q<{ name: string }>(
      `SELECT r.name FROM user_role_assignments a JOIN roles r ON r.id=a."roleId" WHERE a."userId"=$1`,
      [userId],
    );
    const u = await this.db.one<{ status: string; mfaEnabled: boolean }>(
      `SELECT status,"mfaEnabled" FROM users WHERE id=$1`,
      [userId],
    );
    return u?.status === 'ACTIVE' && !u.mfaEnabled && roles.map((r) => r.name).join() === 'CUSTOMER';
  }

  async complete(c: GoogleClaims, s: OAuthState, ip?: string, ua?: string): Promise<OAuthOutcome> {
    const identity = await this.db.one<{ userId: string }>(
      `SELECT "userId" FROM user_identities WHERE provider='google' AND subject=$1`,
      [c.sub],
    );
    if (s.linkUserId) {
      if (identity && identity.userId !== s.linkUserId) return { refused: 'failed' };
      if (!(await this.isCustomerOnly(s.linkUserId))) return { refused: 'not_customer' };
      await this.db.q(
        `INSERT INTO user_identities ("userId",provider,subject,email) VALUES ($1,'google',$2,$3)
         ON CONFLICT DO NOTHING`,
        [s.linkUserId, c.sub, c.email],
      );
      return { linked: true };
    }
    let userId = identity?.userId;
    if (userId) {
      if (!(await this.isCustomerOnly(userId))) return { refused: 'not_customer' };
    } else {
      // Registration does not verify email ownership, so a matching address is never auto-linked:
      // the owner signs in with the password and links Google from the account page.
      if (await this.db.one(`SELECT 1 FROM users WHERE email=$1`, [c.email]))
        return { refused: 'password_first' };
      if (!s.consent) return { refused: 'consent' };
      const hash = await argon2.hash(randomBytes(48).toString('base64url'), {
        type: argon2.argon2id,
      });
      userId = await this.db.tx(async (tx) => {
        const id = (
          await tx.query<{ id: string }>(
            `INSERT INTO users (email,"fullName","passwordHash") VALUES ($1,$2,$3) RETURNING id`,
            [c.email, c.name.length >= 2 ? c.name : c.email.split('@')[0], hash],
          )
        ).rows[0].id;
        await tx.query(
          `INSERT INTO user_role_assignments ("userId","roleId") SELECT $1,id FROM roles WHERE name='CUSTOMER'`,
          [id],
        );
        await tx.query(
          `INSERT INTO user_consents ("userId",purpose,version,granted) VALUES ($1,'PRIVACY_NOTICE','draft-1',true)`,
          [id],
        );
        await tx.query(
          `INSERT INTO user_identities ("userId",provider,subject,email) VALUES ($1,'google',$2,$3)`,
          [id, c.sub, c.email],
        );
        await audit(tx, { actorId: id, action: 'user.register', entityType: 'user', entityId: id });
        return id;
      });
    }
    const session = await this.auth.createSession(userId, false, ip, ua);
    await audit(this.db, { actorId: userId, action: 'auth.login', entityType: 'session' });
    return { session: session.token };
  }
}
