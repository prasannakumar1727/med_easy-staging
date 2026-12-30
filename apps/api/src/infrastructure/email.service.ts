import net from 'net';
import tls from 'tls';
import type { Env } from '../config/env';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailResult {
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  error?: string;
}

export interface EmailProvider {
  readonly name: 'none' | 'log' | 'smtp';
  send(msg: EmailMessage): Promise<EmailResult>;
}

export const noneEmailProvider: EmailProvider = {
  name: 'none',
  send: async () => ({ status: 'SKIPPED', error: 'EMAIL_PROVIDER is not configured' }),
};

export const logEmailProvider: EmailProvider = {
  name: 'log',
  send: async (msg) => {
    console.log(
      JSON.stringify({
        event: 'email.log_only',
        toDomain: msg.to.split('@')[1] ?? 'unknown',
        subject: msg.subject,
      }),
    );
    return { status: 'SENT' };
  },
};

function sanitizeHeader(v: string): string {
  return v.replace(/[\r\n]/g, ' ').trim();
}

/**
 * Lightweight zero-dependency SMTP client (RFC 5321).
 * Supports plain TCP (for local Mailpit/Mailhog/testing) and implicit TLS (port 465 / SMTP_SECURE=true)
 * with optional AUTH LOGIN. Fails honestly with status='FAILED' on any network or SMTP error.
 */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp' as const;
  constructor(
    private cfg: {
      host: string;
      port: number;
      secure: boolean;
      user?: string;
      pass?: string;
      from: string;
      timeoutMs?: number;
    },
  ) {}

  send(msg: EmailMessage): Promise<EmailResult> {
    const timeoutMs = this.cfg.timeoutMs ?? 10_000;
    return new Promise((resolve) => {
      let settled = false;
      const socket: net.Socket | tls.TLSSocket = this.cfg.secure
        ? tls.connect({ host: this.cfg.host, port: this.cfg.port })
        : net.createConnection({ host: this.cfg.host, port: this.cfg.port });

      const finish = (result: EmailResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };

      socket.setTimeout(timeoutMs, () => finish({ status: 'FAILED', error: 'SMTP timeout' }));
      socket.on('error', (err) => finish({ status: 'FAILED', error: `SMTP error: ${err.message}` }));

      const steps: Array<{ expect: string; send?: () => string }> = [
        { expect: '220', send: () => 'EHLO medeasy.local\r\n' },
        ...(this.cfg.user && this.cfg.pass
          ? [
              { expect: '250', send: () => 'AUTH LOGIN\r\n' },
              { expect: '334', send: () => `${Buffer.from(this.cfg.user!).toString('base64')}\r\n` },
              { expect: '334', send: () => `${Buffer.from(this.cfg.pass!).toString('base64')}\r\n` },
            ]
          : []),
        { expect: this.cfg.user && this.cfg.pass ? '235' : '250', send: () => `MAIL FROM:<${sanitizeHeader(this.cfg.from)}>\r\n` },
        { expect: '250', send: () => `RCPT TO:<${sanitizeHeader(msg.to)}>\r\n` },
        { expect: '250', send: () => 'DATA\r\n' },
        {
          expect: '354',
          send: () => {
            const safeBody = msg.text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
            return [
              `From: <${sanitizeHeader(this.cfg.from)}>`,
              `To: <${sanitizeHeader(msg.to)}>`,
              `Subject: ${sanitizeHeader(msg.subject)}`,
              `Date: ${new Date().toUTCString()}`,
              'MIME-Version: 1.0',
              'Content-Type: text/plain; charset=utf-8',
              '',
              safeBody,
              '.',
              '',
            ].join('\r\n');
          },
        },
        { expect: '250', send: () => 'QUIT\r\n' },
      ];

      let idx = 0;
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        // Wait for complete SMTP reply line (code followed by space, not dash)
        const lines = buf.split(/\r?\n/).filter(Boolean);
        const last = lines[lines.length - 1] ?? '';
        if (!/^\d{3} /.test(last)) return;
        buf = '';
        const step = steps[idx];
        if (!step) return finish({ status: 'SENT' });
        if (!last.startsWith(step.expect)) {
          return finish({ status: 'FAILED', error: `SMTP unexpected reply at step ${idx}: ${last}` });
        }
        idx++;
        if (idx === steps.length) {
          socket.end(step.send?.() ?? '');
          if (!settled) {
            settled = true;
            resolve({ status: 'SENT' });
          }
          return;
        }
        if (step.send) socket.write(step.send());
      });
    });
  }
}

export function createEmailProvider(
  env: Pick<
    Env,
    'EMAIL_PROVIDER' | 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM'
  >,
): EmailProvider {
  if (env.EMAIL_PROVIDER === 'smtp') {
    if (!env.SMTP_HOST || !env.SMTP_FROM) {
      throw new Error('EMAIL_PROVIDER=smtp requires SMTP_HOST and SMTP_FROM');
    }
    return new SmtpEmailProvider({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ?? 587,
      secure: env.SMTP_SECURE === 'true',
      user: env.SMTP_USER || undefined,
      pass: env.SMTP_PASS || undefined,
      from: env.SMTP_FROM,
    });
  }
  if (env.EMAIL_PROVIDER === 'log') return logEmailProvider;
  return noneEmailProvider;
}
